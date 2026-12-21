@description('Azure region for the Microsoft Foundry (AIServices) account. GPT-Live-1.2 is supported in regions such as eastus2.')
param location string

@description('Name of the Microsoft Foundry (AIServices) account. Must be globally unique (2-64 alphanumeric/hyphen chars).')
param accountName string

@description('Deployment name for the GPT-Live-1.2 model.')
param liveDeploymentName string = 'gpt-live-1-2'

@description('Model version for gpt-live-1.2.')
param liveModelVersion string = '2026-12-18'

@description('Capacity (in thousands of tokens per minute) for gpt-live-1.2.')
@minValue(1)
param liveModelCapacity int = 10

@description('Deployment name for the delegation model (gpt-5).')
param delegationDeploymentName string = 'gpt-5'

@description('Model version for gpt-5.')
param delegationModelVersion string = '2025-08-07'

@description('Capacity (in thousands of tokens per minute) for gpt-5.')
@minValue(1)
param delegationModelCapacity int = 10

@description('Optional tags to apply to resources.')
param tags object = {}

resource foundryAccount 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: accountName
  location: location
  tags: tags
  kind: 'AIServices'
  sku: {
    name: 'S0'
  }
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    customSubDomainName: accountName
    publicNetworkAccess: 'Enabled'
    allowProjectManagement: true
  }
}

resource liveDeployment 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: foundryAccount
  name: liveDeploymentName
  sku: {
    name: 'GlobalStandard'
    capacity: liveModelCapacity
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: 'gpt-live-1.2'
      version: liveModelVersion
    }
    versionUpgradeOption: 'OnceNewDefaultVersionAvailable'
  }
}

resource delegationDeployment 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: foundryAccount
  name: delegationDeploymentName
  sku: {
    name: 'GlobalStandard'
    capacity: delegationModelCapacity
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: 'gpt-5'
      version: delegationModelVersion
    }
    versionUpgradeOption: 'OnceNewDefaultVersionAvailable'
  }
  dependsOn: [
    liveDeployment
  ]
}

output accountId string = foundryAccount.id
output accountName string = foundryAccount.name
output endpoint string = foundryAccount.properties.endpoint
output liveDeploymentName string = liveDeployment.name
output delegationDeploymentName string = delegationDeployment.name
