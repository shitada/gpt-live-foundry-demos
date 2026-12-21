#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Deploys Microsoft Foundry (gpt-live-1.2 + gpt-5) and all 3 GPT-Live demo apps to Azure Container Apps.
.EXAMPLE
    ./scripts/deploy.ps1 -ResourceGroup rg-gpt-live-demos -Location eastus2 -NamePrefix gptlive
#>
[CmdletBinding()]
param(
    [string]$ResourceGroup = "rg-gpt-live-demos",
    [string]$Location = "eastus2",
    [string]$NamePrefix = "gptlive",
    [string]$ImageTag = (Get-Date -Format "yyyyMMddHHmmss")
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$InfraDir = Join-Path $RepoRoot "infra"

Write-Host "==> Checking Azure CLI login..." -ForegroundColor Cyan
az account show --output none
if ($LASTEXITCODE -ne 0) {
    throw "Not logged in to Azure CLI. Run 'az login' first."
}

$DeployerPrincipalId = ""
try {
    $oid = az ad signed-in-user show --query id -o tsv 2>$null
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($oid)) {
        $DeployerPrincipalId = $oid.Trim()
    }
} catch {
    # Service principal or non-interactive login; skip user RBAC assignment
}

Write-Host "==> Creating resource group '$ResourceGroup' in '$Location'..." -ForegroundColor Cyan
az group create --name $ResourceGroup --location $Location --output none
if ($LASTEXITCODE -ne 0) { throw "Failed to create resource group." }

Write-Host "==> Deploying Bicep infrastructure (Foundry + models + ACR + Container Apps)..." -ForegroundColor Cyan
$deployParams = @(
    "deployment", "group", "create",
    "--resource-group", $ResourceGroup,
    "--name", "gpt-live-demos-$ImageTag",
    "--template-file", (Join-Path $InfraDir "main.bicep"),
    "--parameters", (Join-Path $InfraDir "main.bicepparam"),
    "--parameters", "location=$Location", "namePrefix=$NamePrefix", "deployerPrincipalId=$DeployerPrincipalId",
    "--query", "properties.outputs",
    "-o", "json"
)
$outputsJson = az @deployParams
if ($LASTEXITCODE -ne 0) { throw "Bicep deployment failed." }

$outputs = $outputsJson | ConvertFrom-Json
$foundryName = $outputs.foundryAccountName.value
$acrName = $outputs.acrName.value
$acrLoginServer = $outputs.acrLoginServer.value

$apps = @(
    @{
        Name    = $outputs.insuranceAppName.value
        Image   = "insurance-concierge"
        Context = Join-Path $RepoRoot "apps/insurance-concierge"
        Url     = $outputs.insuranceAppUrl.value
    },
    @{
        Name    = $outputs.biAppName.value
        Image   = "bi-copilot"
        Context = Join-Path $RepoRoot "apps/bi-copilot"
        Url     = $outputs.biAppUrl.value
    },
    @{
        Name    = $outputs.acAppName.value
        Image   = "ac-camera-helper"
        Context = Join-Path $RepoRoot "apps/ac-camera-helper"
        Url     = $outputs.acAppUrl.value
    }
)

foreach ($app in $apps) {
    $fullImage = "${acrLoginServer}/$($app.Image):${ImageTag}"
    Write-Host "==> Building image '$($app.Image):$ImageTag' in ACR '$acrName'..." -ForegroundColor Cyan
    az acr build --registry $acrName --image "$($app.Image):$ImageTag" $app.Context --no-logs
    if ($LASTEXITCODE -ne 0) { throw "ACR build failed for $($app.Image)." }

    Write-Host "==> Configuring ACR Managed Identity & updating Container App '$($app.Name)'..." -ForegroundColor Cyan
    az containerapp registry set `
        --name $app.Name `
        --resource-group $ResourceGroup `
        --server $acrLoginServer `
        --identity system `
        --output none
    if ($LASTEXITCODE -ne 0) { throw "Failed to configure ACR registry for $($app.Name)." }

    az containerapp update `
        --name $app.Name `
        --resource-group $ResourceGroup `
        --image $fullImage `
        --output none
    if ($LASTEXITCODE -ne 0) { throw "Failed to update Container App $($app.Name)." }
}

Write-Host ""
Write-Host "Deployment complete!" -ForegroundColor Green
Write-Host "Microsoft Foundry Resource : $foundryName"
Write-Host "Container Registry (ACR)   : $acrLoginServer"
Write-Host ""
Write-Host "Live Demo URLs:" -ForegroundColor Green
foreach ($app in $apps) {
    Write-Host "  - $($app.Name): $($app.Url)"
}
