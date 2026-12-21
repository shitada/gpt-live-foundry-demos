#!/usr/bin/env bash
set -euo pipefail

RESOURCE_GROUP="${1:-rg-gpt-live-demos}"
LOCATION="${2:-eastus2}"
NAME_PREFIX="${3:-gptlive}"
IMAGE_TAG="${4:-$(date +%Y%m%d%H%M%S)}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
INFRA_DIR="${REPO_ROOT}/infra"

echo "==> Checking Azure CLI login..."
az account show --output none

DEPLOYER_PRINCIPAL_ID="$(az ad signed-in-user show --query id -o tsv 2>/dev/null || true)"

echo "==> Creating resource group '${RESOURCE_GROUP}' in '${LOCATION}'..."
az group create --name "${RESOURCE_GROUP}" --location "${LOCATION}" --output none

echo "==> Deploying Bicep infrastructure (Foundry + models + ACR + Container Apps)..."
OUTPUTS_JSON="$(az deployment group create \
  --resource-group "${RESOURCE_GROUP}" \
  --name "gpt-live-demos-${IMAGE_TAG}" \
  --template-file "${INFRA_DIR}/main.bicep" \
  --parameters "${INFRA_DIR}/main.bicepparam" \
  --parameters location="${LOCATION}" namePrefix="${NAME_PREFIX}" deployerPrincipalId="${DEPLOYER_PRINCIPAL_ID}" \
  --query "properties.outputs" \
  -o json)"

get_output() {
  local key="$1"
  node -e "const o = JSON.parse(process.argv[1]); console.log(o[process.argv[2]].value);" "${OUTPUTS_JSON}" "${key}"
}

FOUNDRY_NAME="$(get_output foundryAccountName)"
ACR_NAME="$(get_output acrName)"
ACR_LOGIN_SERVER="$(get_output acrLoginServer)"
INSURANCE_APP="$(get_output insuranceAppName)"
INSURANCE_URL="$(get_output insuranceAppUrl)"
BI_APP="$(get_output biAppName)"
BI_URL="$(get_output biAppUrl)"
AC_APP="$(get_output acAppName)"
AC_URL="$(get_output acAppUrl)"

deploy_app() {
  local app_name="$1"
  local image_name="$2"
  local context_dir="$3"
  local full_image="${ACR_LOGIN_SERVER}/${image_name}:${IMAGE_TAG}"

  echo "==> Building image '${image_name}:${IMAGE_TAG}' in ACR '${ACR_NAME}'..."
  az acr build --registry "${ACR_NAME}" --image "${image_name}:${IMAGE_TAG}" "${context_dir}" --no-logs

  echo "==> Configuring ACR Managed Identity & updating Container App '${app_name}'..."
  az containerapp registry set \
    --name "${app_name}" \
    --resource-group "${RESOURCE_GROUP}" \
    --server "${ACR_LOGIN_SERVER}" \
    --identity system \
    --output none

  az containerapp update \
    --name "${app_name}" \
    --resource-group "${RESOURCE_GROUP}" \
    --image "${full_image}" \
    --output none
}

deploy_app "${INSURANCE_APP}" "insurance-concierge" "${REPO_ROOT}/apps/insurance-concierge"
deploy_app "${BI_APP}" "bi-copilot" "${REPO_ROOT}/apps/bi-copilot"
deploy_app "${AC_APP}" "ac-camera-helper" "${REPO_ROOT}/apps/ac-camera-helper"

echo ""
echo "Deployment complete!"
echo "Microsoft Foundry Resource : ${FOUNDRY_NAME}"
echo "Container Registry (ACR)   : ${ACR_LOGIN_SERVER}"
echo ""
echo "Live Demo URLs:"
echo "  - ${INSURANCE_APP}: ${INSURANCE_URL}"
echo "  - ${BI_APP}: ${BI_URL}"
echo "  - ${AC_APP}: ${AC_URL}"
