# Set up Azure and Korrigan

## Existing deployment

For [routine infrastructure changes](DEPLOYMENT.md#maintain-the-infrastructure),
reuse the workflow identity's object ID as `deployment_principal_id`. You
don't need to run Korrigan if you've saved the ID in `terraform.tfvars`.

To inspect the workflow identity or [OIDC subject](#configure-the-github-oidc-subject),
sign in to Korrigan and use the IDs for the `Delta Board` project and its
`DeltaBoard` workflow:

```powershell
korrigan project list
korrigan consumer list PROJECT_ID
korrigan consumer setup PROJECT_ID OBJECT_ID
```

`korrigan consumer setup` displays the configuration without changing it.

## New installation

Bicep creates only the Terraform backend and its resource group. Korrigan
registers the workflow without Azure access to Delta Board. Terraform creates
the workload resource group and starts the app from
the public `ghcr.io/yoannchaudet/delta-board:1.0.1` image before granting its
new identity access to Azure Container Registry (ACR). Only then does the
workflow need to publish a private image.

Run the commands from the repository root in PowerShell 7.4 or later. Use
Azure CLI with Bicep and the Container Apps extension, Terraform 1.11 or later
in the 1.x series, GitHub CLI, and the [Korrigan CLI](https://github.com/yoannchaudet/korrigan#use-the-korrigan-cli).
The Korrigan service and [shared registry](https://github.com/yoannchaudet/mavensoul.studio-infrastructure)
must already exist. Pause pushes to `main` until setup finishes.

### Create the foundation

Sign in as an operator who can create resource groups, custom roles, and role
assignments. Check that the subscription has registered `Microsoft.Storage`,
`Microsoft.App`, `Microsoft.OperationalInsights`, and `Microsoft.ManagedIdentity`.
For each missing provider, run `az provider register --namespace PROVIDER --wait`
after selecting the subscription. Review the preview before applying:

```powershell
az login
az account set --subscription 'MSDN (Non Prod)'
$subscription = az account show --query id -o tsv
./scripts/bootstrap.ps1 -SubscriptionId $subscription
./scripts/bootstrap.ps1 -SubscriptionId $subscription -Apply
```

Bicep stores Terraform state in `rg-delta-board-foundation`. Keep the
`delta-board-foundation` deployment record so the Terraform wrapper can find
the storage account. If the app already exists but its state is missing,
stop and recover the state instead of provisioning again.

### Register the workflow with Korrigan

Use the public Korrigan CLI application ID, not the deployment client ID:

```powershell
korrigan login --client-id CLI_CLIENT_ID
korrigan project list
```

Reuse `Delta Board`. Only if it's missing, run `korrigan project create 'Delta Board'`.
Once the project is ready, use its ID to find the workflow:

```powershell
$project = 'PROJECT_ID'
korrigan consumer list $project
```

If `DeltaBoard` already identifies the workflow below, skip registration.
If registration is incomplete, resolve it before continuing. Only register a
new consumer if none exists:

```powershell
korrigan consumer register-workflow $project DeltaBoard `
  --repository yoannchaudet/delta-board --path .github/workflows/deploy.yml --branch main
```

Get the workflow object ID from Korrigan. Terraform uses it to grant deployment access:

```powershell
$consumers = korrigan consumer list $project --json | ConvertFrom-Json
$deploy = @($consumers | Where-Object {
  $_.status -ceq 'Succeeded' -and
  $_.workflow.repository -ceq 'yoannchaudet/delta-board' -and
  $_.workflow.path -ceq '.github/workflows/deploy.yml' -and
  $_.workflow.branch -ceq 'main'
})
if ($deploy.Count -ne 1) { throw 'Expected one registered deployment workflow.' }
$objectId = $deploy[0].objectId
korrigan consumer setup $project $objectId
```

Match `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` in [deploy.yml](../.github/workflows/deploy.yml)
to the login example. Set `AZURE_SUBSCRIPTION_ID` to `$subscription`, not the
Korrigan identity subscription. Terraform uses `$objectId`, not the client ID.
Registration doesn't change GitHub or grant access to the app.

### Configure the GitHub OIDC subject

The repository uses OpenID Connect (OIDC) with issuer
`https://token.actions.githubusercontent.com` and audience `api://AzureADTokenExchange`.
Both workflow references must match the following `sub` claim, in this order:

```text
workflow_ref:yoannchaudet/delta-board/.github/workflows/deploy.yml@refs/heads/main:job_workflow_ref:yoannchaudet/delta-board/.github/workflows/deploy.yml@refs/heads/main
```

Keep Azure jobs directly in `deploy.yml`. A reusable workflow changes
`job_workflow_ref`. Protect `main`: any job in this file with `id-token: write`
can use the identity.

The [repository subject template](https://docs.github.com/en/rest/actions/oidc#set-the-customization-template-for-an-oidc-subject-claim-for-a-repository)
affects every OIDC job. Use GitHub CLI with repository administrator access.
Save the current settings and check all existing cloud trusts before changing it:

```powershell
$endpoint = 'repos/yoannchaudet/delta-board/actions/oidc/customization/sub'
$before = gh api --method GET $endpoint --jq 'if .use_default then {use_default} else {use_default,include_claim_keys} end'
if ($LASTEXITCODE -or -not $before) { throw 'Could not read the current OIDC template.' }
$before
```

If the template already matches, skip the `PUT`. Otherwise, prepare the other
trusts first. Disable the default format and send the claim keys in the order
shown by `korrigan consumer setup`:

```powershell
gh api --method PUT repos/yoannchaudet/delta-board/actions/oidc/customization/sub `
  -F 'use_default=false' `
  -F 'include_claim_keys[]=workflow_ref' `
  -F 'include_claim_keys[]=job_workflow_ref'
if ($LASTEXITCODE) { throw 'Could not update the OIDC template.' }
gh api --method GET $endpoint --jq '{use_default,include_claim_keys}'
```

Confirm that GitHub returns this configuration:

```json
{"use_default":false,"include_claim_keys":["workflow_ref","job_workflow_ref"]}
```

With `deploy.yml` on `main`, verify federation before granting access.
This job signs in without a subscription grant and doesn't deploy:

```powershell
gh workflow run deploy.yml --ref main -f verify_identity=true
gh run list --workflow deploy.yml --branch main --event workflow_dispatch --limit 1
gh run view RUN_ID --log | Select-String 'subject claim'
```

Wait for `verify` to succeed and compare the subject with the value above.
If the change breaks sign-in, restore the saved template in the same session
with `$before | gh api --method PUT $endpoint --input -` and stop.

### Provision the app and configure DNS

Terraform requires the workflow object ID for both the `-AppOnly` and full
plans. Set it in the current session and keep it set through both steps.
An existing `infra/terraform/terraform.tfvars` takes precedence, so check that
it doesn't override the ID. Use `-AppOnly` only for the first provisioning
step, before DNS records exist. Expect Terraform to create `rg-delta-board`
in `westus2`, the log workspace, the Container Apps environment, and the app:

```powershell
$env:TF_VAR_deployment_principal_id = $objectId
./scripts/terraform.ps1 plan -AppOnly
./scripts/terraform.ps1 apply -AppOnly
az containerapp show -g rg-delta-board -n delta-board `
  --query '{cname:properties.configuration.ingress.fqdn,txt:properties.customDomainVerificationId}'
```

In `mavensoul.studio`, publish `delta-board` as an unproxied CNAME to `cname`
and `asuid.delta-board` as a TXT record containing `txt`. Once both resolve,
run the full plan and apply. Terraform adds the hostname before requesting the
managed certificate and grants access to the app and the `delta-board` repository:

```powershell
./scripts/terraform.ps1 plan
./scripts/terraform.ps1 apply
```

Bind the issued certificate to the new hostname:

```powershell
$cert = az containerapp env certificate list -g rg-delta-board -n delta-board `
  --managed-certificates-only --query "[?properties.subjectName=='delta-board.mavensoul.studio'].id" -o tsv
if (-not $cert -or @($cert).Count -ne 1) { throw 'Expected one Delta Board certificate.' }
az containerapp hostname bind -g rg-delta-board -n delta-board `
  --hostname delta-board.mavensoul.studio --certificate $cert
Invoke-RestMethod https://delta-board.mavensoul.studio/health
```

The workflow gets `Container Registry Repository Contributor` and the app gets
`Container Registry Repository Reader`. Check that both grants require the
exact repository name `delta-board`. Pushes to `main` run
[automatic cleanup](DEPLOYMENT.md#manage-image-retention). Manual deployments
preview cleanup without deleting images.

After the grants take effect, [deploy `main`](DEPLOYMENT.md#run-the-workflow-manually).
Confirm the public smoke test passes and `./scripts/terraform.ps1 plan` reports
no changes before resuming pushes.
