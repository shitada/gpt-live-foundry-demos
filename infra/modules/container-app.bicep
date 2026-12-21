@description('Azure region for the Container App.')
param location string

@description('Name of the Container App.')
param appName string

@description('Resource ID of the Container Apps Environment.')
param environmentId string

@description('Name of the Azure Container Registry.')
param acrName string

@description('Name of the Microsoft Foundry (AIServices) account.')
param foundryAccountName string

@description('Initial container image to deploy (placeholder before ACR build).')
param containerImage string

@description('Deployment name for GPT-Live-1.2.')
param liveDeploymentName string

@description('Deployment name for the delegation model (gpt-5).')
param delegationDeploymentName string

@description('Default voice name for GPT-Live-1.2 audio output.')
param gptLiveVoice string = 'marin'

@description('Optional tags to apply to resources.')
param tags object = {}

// Built-in Azure RBAC role definition IDs
var cognitiveServicesOpenAIUserRoleId = '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
var cognitiveServicesUserRoleId = 'a97b65f3-24c7-4388-baec-2e87135dc908'
var acrPullRoleId = '7f951dda-4ed3-4680-a7ca-43fe172d538d'

resource foundryAccount 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: foundryAccountName
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: acrName
}

resource containerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  tags: tags
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    managedEnvironmentId: environmentId
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
    }
    template: {
      containers: [
        {
          name: appName
          image: containerImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'PORT'
              value: '8080'
            }
            {
              name: 'AZURE_FOUNDRY_RESOURCE_NAME'
              value: foundryAccountName
            }
            {
              name: 'GPT_LIVE_DEPLOYMENT_NAME'
              value: liveDeploymentName
            }
            {
              name: 'DELEGATION_DEPLOYMENT_NAME'
              value: delegationDeploymentName
            }
            {
              name: 'GPT_LIVE_VOICE'
              value: gptLiveVoice
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 3
      }
    }
  }
}

resource openAIUserRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundryAccount.id, containerApp.id, cognitiveServicesOpenAIUserRoleId)
  scope: foundryAccount
  properties: {
    principalId: containerApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cognitiveServicesOpenAIUserRoleId)
  }
}

resource cognitiveUserRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundryAccount.id, containerApp.id, cognitiveServicesUserRoleId)
  scope: foundryAccount
  properties: {
    principalId: containerApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cognitiveServicesUserRoleId)
  }
}

resource acrPullRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, containerApp.id, acrPullRoleId)
  scope: acr
  properties: {
    principalId: containerApp.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPullRoleId)
  }
}

output name string = containerApp.name
output fqdn string = containerApp.properties.configuration.ingress.fqdn
output url string = 'https://${containerApp.properties.configuration.ingress.fqdn}'
output principalId string = containerApp.identity.principalId
