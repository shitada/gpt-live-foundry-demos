targetScope = 'resourceGroup'

@description('Azure region for all resources. Use a region where gpt-live-1.2 and gpt-5 are available (e.g., eastus2).')
param location string = 'eastus2'

@description('Short prefix for resource names (lowercase alphanumeric and hyphens, 3-16 chars).')
@minLength(3)
@maxLength(16)
param namePrefix string = 'gptlive'

@description('Deployment name for GPT-Live-1.2.')
param liveDeploymentName string = 'gpt-live-1-2'

@description('Model version for gpt-live-1.2.')
param liveModelVersion string = '2026-12-18'

@description('Capacity (TPM in thousands) for gpt-live-1.2.')
@minValue(1)
param liveModelCapacity int = 10

@description('Deployment name for the delegation model (gpt-5).')
param delegationDeploymentName string = 'gpt-5'

@description('Model version for gpt-5.')
param delegationModelVersion string = '2025-08-07'

@description('Capacity (TPM in thousands) for gpt-5.')
@minValue(1)
param delegationModelCapacity int = 10

@description('Default voice for GPT-Live-1.2 audio output.')
param gptLiveVoice string = 'marin'

@description('Placeholder image used on initial deployment before building app images in ACR.')
param placeholderImage string = 'mcr.microsoft.com/azuredocs/containerapps-helloworld:latest'

@description('Optional Entra ID Object ID of a developer user to grant Foundry RBAC for local testing.')
param deployerPrincipalId string = ''

var uniqueSuffix = take(uniqueString(resourceGroup().id, namePrefix), 6)
var cleanPrefix = toLower(replace(namePrefix, '-', ''))

var foundryAccountName = '${namePrefix}-foundry-${uniqueSuffix}'
var logAnalyticsName = '${namePrefix}-law-${uniqueSuffix}'
var acrName = take('${cleanPrefix}acr${uniqueSuffix}', 50)
var containerAppEnvName = '${namePrefix}-cae-${uniqueSuffix}'

var tags = {
  project: 'gpt-live-foundry-demos'
  managedBy: 'bicep'
}

var cognitiveServicesOpenAIUserRoleId = '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
var cognitiveServicesUserRoleId = 'a97b65f3-24c7-4388-baec-2e87135dc908'

// 1. Microsoft Foundry (AIServices) + Model Deployments (gpt-live-1.2 & gpt-5)
module foundry './modules/foundry.bicep' = {
  name: 'deploy-foundry'
  params: {
    location: location
    accountName: foundryAccountName
    liveDeploymentName: liveDeploymentName
    liveModelVersion: liveModelVersion
    liveModelCapacity: liveModelCapacity
    delegationDeploymentName: delegationDeploymentName
    delegationModelVersion: delegationModelVersion
    delegationModelCapacity: delegationModelCapacity
    tags: tags
  }
}

// 2. Log Analytics Workspace
resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: logAnalyticsName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

// 3. Azure Container Registry (Managed Identity AcrPull, admin disabled)
resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: acrName
  location: location
  tags: tags
  sku: {
    name: 'Basic'
  }
  properties: {
    adminUserEnabled: false
  }
}

// 4. Shared Azure Container Apps Environment
resource containerAppEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: containerAppEnvName
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
  }
}

// 5. Three Container Apps on the shared environment with Managed Identity RBAC
module insuranceApp './modules/container-app.bicep' = {
  name: 'deploy-app-insurance'
  params: {
    location: location
    appName: 'gpt-live-insurance-demo'
    environmentId: containerAppEnv.id
    acrName: acr.name
    foundryAccountName: foundry.outputs.accountName
    containerImage: placeholderImage
    liveDeploymentName: liveDeploymentName
    delegationDeploymentName: delegationDeploymentName
    gptLiveVoice: gptLiveVoice
    tags: tags
  }
}

module biApp './modules/container-app.bicep' = {
  name: 'deploy-app-bi'
  params: {
    location: location
    appName: 'gpt-live-bi-copilot'
    environmentId: containerAppEnv.id
    acrName: acr.name
    foundryAccountName: foundry.outputs.accountName
    containerImage: placeholderImage
    liveDeploymentName: liveDeploymentName
    delegationDeploymentName: delegationDeploymentName
    gptLiveVoice: gptLiveVoice
    tags: tags
  }
}

module acApp './modules/container-app.bicep' = {
  name: 'deploy-app-ac'
  params: {
    location: location
    appName: 'gpt-live-ac-helper'
    environmentId: containerAppEnv.id
    acrName: acr.name
    foundryAccountName: foundry.outputs.accountName
    containerImage: placeholderImage
    liveDeploymentName: liveDeploymentName
    delegationDeploymentName: delegationDeploymentName
    gptLiveVoice: gptLiveVoice
    tags: tags
  }
}

// Optional: Grant deploying user RBAC for local development (`az login` + `npm start`)
resource foundryAccountRef 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: foundryAccountName
  dependsOn: [
    foundry
  ]
}

resource deployerOpenAIUserRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(deployerPrincipalId)) {
  name: guid(foundryAccountRef.id, deployerPrincipalId, cognitiveServicesOpenAIUserRoleId)
  scope: foundryAccountRef
  properties: {
    principalId: deployerPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cognitiveServicesOpenAIUserRoleId)
  }
}

resource deployerCognitiveUserRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(deployerPrincipalId)) {
  name: guid(foundryAccountRef.id, deployerPrincipalId, cognitiveServicesUserRoleId)
  scope: foundryAccountRef
  properties: {
    principalId: deployerPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cognitiveServicesUserRoleId)
  }
}

output foundryAccountName string = foundry.outputs.accountName
output foundryEndpoint string = foundry.outputs.endpoint
output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output containerAppEnvName string = containerAppEnv.name
output insuranceAppName string = insuranceApp.outputs.name
output insuranceAppUrl string = insuranceApp.outputs.url
output biAppName string = biApp.outputs.name
output biAppUrl string = biApp.outputs.url
output acAppName string = acApp.outputs.name
output acAppUrl string = acApp.outputs.url
