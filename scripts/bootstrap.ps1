#requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [guid] $SubscriptionId,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$account = az account show -o json | ConvertFrom-Json
if ($account.user.type -ne 'user' -or $account.id -ne $SubscriptionId) {
    throw 'Select the workload subscription with az account set before looking up the signed-in operator.'
}
$operator = az ad signed-in-user show --query id -o tsv
if (-not $operator) { throw 'Cannot determine the operator object ID.' }

$deployment = @(
    '--name', 'delta-board-foundation'
    '--location', 'westus2'
    '--subscription', $SubscriptionId
    '--template-file', (Join-Path $PSScriptRoot '../infra/bootstrap/main.bicep')
    '--parameters', "operatorObjectId=$operator"
)
if ($Apply) {
    az deployment sub create @deployment --confirm-with-what-if --query properties.outputs
} else {
    az deployment sub what-if @deployment
}
