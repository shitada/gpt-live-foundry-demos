using './main.bicep'

param location = 'eastus2'
param namePrefix = 'gptlive'
param liveDeploymentName = 'gpt-live-1-2'
param liveModelVersion = '2026-12-18'
param liveModelCapacity = 10
param delegationDeploymentName = 'gpt-5'
param delegationModelVersion = '2025-08-07'
param delegationModelCapacity = 10
param gptLiveVoice = 'marin'
