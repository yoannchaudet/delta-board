# Set up Azure and Korrigan

## Existing deployment

For [routine deployments and rollbacks](DEPLOYMENT.md), use GitHub Actions.
You don't need the Korrigan CLI. For [infrastructure changes](DEPLOYMENT.md#maintain-the-infrastructure),
reuse `deployment_principal_id` in `infra/terraform/terraform.tfvars`.

To recover the object ID, [look up the workflow identity](#look-up-the-workflow-identity).
If you're troubleshooting sign-in, use that ID to [check federation](#check-federation).
Don't repeat the bootstrap or register another identity.

## New installation

Bicep creates only the Terraform backend and its resource group. Korrigan
registers the workflow without Azure access to Delta Board. Terraform creates
the workload resource group and starts the app from
the public `ghcr.io/yoannchaudet/delta-board:1.0.1` image before granting its
new identity access to Azure Container Registry (ACR). Only then does the
workflow need to publish a private image.

Run the commands from the repository root in PowerShell 7.4 or later. Use
Azure CLI with Bicep and the Container Apps extension, Terraform 1.11 or later
in the 1.x series, GitHub CLI, Bash, and the [Korrigan CLI build described below](#look-up-the-workflow-identity).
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

### Look up the workflow identity

These examples require the [Korrigan CLI changes for workflow verification](https://github.com/yoannchaudet/korrigan/pull/59).
Until they merge, [build the CLI](https://github.com/yoannchaudet/korrigan/blob/d1692fd1bc53bb447dc9c3c60ee5e7826d654b71/README.md#use-the-korrigan-cli)
from the PR revision (`d1692fd`), not Korrigan's `main` branch.

In PowerShell, sign in as a Korrigan administrator with the public CLI
application ID, not the deployment client ID:

```powershell
korrigan login --client-id CLI_CLIENT_ID
korrigan project list --json
```

For a new installation, create the project with `korrigan project create 'Delta Board'`
only if it's missing. Once `readyForSecrets` is `true`, use the `id` of
`Delta Board` to look up the workflow. All three fields are case-sensitive:

```powershell
$project = 'PROJECT_ID'
$setup = korrigan consumer setup $project `
  --repository yoannchaudet/delta-board --path .github/workflows/deploy.yml --branch main `
  --json | ConvertFrom-Json
```

If the lookup succeeds, skip registration. If it fails, stop unless this is
a new installation and Korrigan reports `Consumer not found in this project.`
In that case, register `DeltaBoard` once:

```powershell
$setup = korrigan consumer register-workflow $project DeltaBoard `
  --repository yoannchaudet/delta-board --path .github/workflows/deploy.yml --branch main `
  --json | ConvertFrom-Json
```

Both commands return the same settings. Use the object ID for Terraform's
`deployment_principal_id`:

```powershell
if ($LASTEXITCODE -or -not $setup.identity.objectId) { throw 'No confirmed workflow identity.' }
$objectId = $setup.identity.objectId
$setup.identity
```

In [deploy.yml](../.github/workflows/deploy.yml), check `AZURE_CLIENT_ID`
against `clientId` and `AZURE_TENANT_ID` against `tenantId`. Use the app's
subscription (`$subscription`) for `AZURE_SUBSCRIPTION_ID`, not
`identitySubscriptionId`. Registration doesn't change GitHub or grant deployment access.

### Configure the GitHub OIDC subject

**Changing the OpenID Connect (OIDC) subject affects every OIDC job in this
repository.** Before changing it, [review all existing cloud trusts](https://github.com/yoannchaudet/korrigan/blob/main/docs/bootstrap.md#configure-the-repository-subject)
and prepare them for the new subject. Generate the instructions without
changing GitHub:

```powershell
korrigan consumer setup $project $objectId --format github-cli
```

Use the printed Bash commands in a separate Bash session with GitHub CLI
signed in as a repository administrator. Keep the PowerShell session open.

1. Inspect the current template and save the backup path. If the backup fails, stop.
2. If `use_default` is `false` and `include_claim_keys` is `["workflow_ref","job_workflow_ref"]` in that order, skip the update.
3. Otherwise, uncomment only the update `PUT`, run it, and read the template back to confirm the change.

If the change breaks sign-in, run the generated restore `PUT` with `"$backup"`
in the same Bash session and stop.

Don't copy the generated YAML. `deploy.yml` already has a `verify` job.
Keep Azure jobs directly in that file so both references identify `deploy.yml`
on `main`. A reusable workflow changes `job_workflow_ref`. Protect `main`:
any job in this file with `id-token: write` can use the identity.

### Check federation

With `deploy.yml` on `main`, return to PowerShell and check the configuration
without running the workflow:

```powershell
korrigan consumer verify $project $objectId --github
```

Korrigan checks project readiness, registration, the Azure managed identity,
and its federated credential. `--github` uses your local `gh` account to check
the repository, workflow file on `main`, and ordered OIDC template.

If an older service returns `404` for verification, the CLI still checks
registration and GitHub but can't confirm live Azure settings. If `gh` is
missing or signed out, it skips the GitHub checks. Investigate warnings:
`incomplete` isn't a pass.

To test actual sign-in before granting access, run the existing `verify` job.
It signs in without requiring a subscription grant and doesn't deploy:

```powershell
$setup.federation.subject
gh workflow run deploy.yml --ref main -f verify_identity=true
gh run list --workflow deploy.yml --branch main --event workflow_dispatch --limit 1
gh run view RUN_ID --log | Select-String 'subject claim'
```

Wait for `verify` to succeed and compare the logged subject with
`$setup.federation.subject` exactly. Neither check tests deployment permissions.
The full Terraform apply grants access to the app and the `delta-board` ACR
repository.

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
