#requires -Version 7.4
[CmdletBinding()]
param(
    [ValidateSet('plan', 'apply')] [string] $Action = 'plan',
    [string] $Subscription = 'MSDN (Non Prod)',
    [string] $RegistrySubscription = 'MSDN (Non Prod)',
    [switch] $AppOnly
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if (Get-ChildItem Env: | Where-Object Name -Match '^(ARM_(CLIENT_.*|ACCESS_KEY|SAS_TOKEN|OIDC_.*|USE_MSI)|TF_CLI_ARGS.*|TF_WORKSPACE|TF_DATA_DIR)$') {
    throw 'Use a clean Azure CLI user session without credential or Terraform overrides.'
}

$workload = az account show --subscription $Subscription -o json | ConvertFrom-Json
$registry = az account show --subscription $RegistrySubscription -o json | ConvertFrom-Json
if ($workload.user.type -ne 'user' -or $registry.user.type -ne 'user' -or
    $workload.user.name -ne $registry.user.name -or $workload.tenantId -ne $registry.tenantId) {
    throw 'Sign in to both subscriptions as the same user in the same tenant.'
}
$state = az deployment sub show --name delta-board-foundation --subscription $workload.id `
    --query properties.outputs.storageAccountName.value -o tsv
if (-not $state) { throw 'Missing storage account. Check the bootstrap deployment.' }

$oldTenant = $env:ARM_TENANT_ID
$oldSubscription = $env:ARM_SUBSCRIPTION_ID
try {
    $env:ARM_TENANT_ID = $workload.tenantId
    $env:ARM_SUBSCRIPTION_ID = $workload.id
    $directory = Join-Path $PSScriptRoot '../infra/terraform'
    terraform "-chdir=$directory" init -input=false -lockfile=readonly "-backend-config=storage_account_name=$state"
    # A new app must exist before the operator can publish its DNS records.
    $options = @()
    if ($AppOnly) { $options += '-target=azurerm_container_app.board' }
    terraform "-chdir=$directory" $Action "-var=registry_subscription_id=$($registry.id)" @options
} finally {
    $env:ARM_TENANT_ID = $oldTenant
    $env:ARM_SUBSCRIPTION_ID = $oldSubscription
}
