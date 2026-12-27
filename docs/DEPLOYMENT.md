# Adopt and deploy Delta Board on Azure

The [deployment workflow](../.github/workflows/deploy.yml) updates an existing
Container App on every push to `main`, including merges. If setup is incomplete,
run `gh workflow disable deploy.yml` before merging. This also pauses push CI,
but pull request checks and public GHCR releases run independently. Wait for
any active deployments to finish before moving resources.

## Bootstrap the state backend

Use PowerShell 7.4 or later, Azure CLI with Bicep, and Terraform 1.11 or later
in the 1.x series. Run these commands from the repository root as an Entra user
with subscription deployment, resource management, custom role, and role
assignment permissions. Register `Microsoft.Storage`, `Microsoft.App`,
`Microsoft.OperationalInsights`, and `Microsoft.ManagedIdentity` if needed.

The existing workload and [shared registry](https://github.com/yoannchaudet/mavensoul.studio-infrastructure)
are in `MSDN (Non Prod)` in West US 2. Confirm the subscriptions are eligible
for the intended use before production depends on them.

```powershell
az login
az account set --subscription 'MSDN (Non Prod)'
$subscription = az account show --query id -o tsv
./scripts/bootstrap.ps1 -SubscriptionId $subscription
./scripts/bootstrap.ps1 -SubscriptionId $subscription -Apply
```

Review the preview before confirming. Bicep owns `rg-delta-board`, initially
empty, and `rg-delta-board-foundation`, which holds the state account. Only
the operator gets `Storage Blob Data Contributor` on the private `tfstate`
container. Shared keys and public blob access are off. Blob versioning and
30-day soft deletion protect state, not loss of the account.

Keep the `delta-board-foundation` subscription deployment record. The
[Terraform wrapper](../scripts/terraform.ps1) reads the account name from its
outputs and uses the Azure CLI session to access `delta-board.tfstate`. If
state is missing, stop and recover it before applying. Don't bootstrap an
independent state for the same resources.

## Move before importing

Terraform import records existing IDs. It doesn't relocate resources.

1. Confirm no other Terraform state manages these resources. Record the current revision, GHCR `1.0.1` digest, hostname, certificate binding, and role assignments. Pause changes to the app.
2. In Azure, select **Move to another resource group** on `Delta-Board`. Select the `delta-board` app, its `delta-board` managed environment, and `workspace-eltaoardqxye` together. Target `rg-delta-board` in the same subscription. The managed certificate is a child of the environment.
3. Run [Azure move validation](https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/move-resource-group-and-subscription). If Azure rejects the app or any dependency, stop. Don't recreate the app, move a subset, or apply Terraform against the empty group.
4. After a successful move, check the resource IDs against [imports.tf](../infra/terraform/imports.tf). Verify log delivery, the existing CNAME, the managed certificate and SNI binding, `https://delta-board.mavensoul.studio/health`, and collaboration from two browsers. Reconcile access tied to old resource IDs. Don't delete the source group until it's empty and the cutover succeeds.

Create the ignored file `infra/terraform/terraform.tfvars` with this explicit
import-only setting:

```hcl
deployment_principal_id = null
```

Run `./scripts/terraform.ps1 plan`. Expect **five imports and zero additions,
changes, or deletions**: workspace, environment, app, hostname, and managed
certificate. If the plan differs, reconcile the configuration with Azure first.
Run `./scripts/terraform.ps1 apply`, review the plan again, then confirm.
Run `./scripts/terraform.ps1 plan` again and require no changes.

The wrapper accepts `-Subscription` and `-RegistrySubscription` for separate
subscriptions in the same tenant. The registry stays outside this state.
Terraform manages only the two repository-specific assignments on it.

## Connect Korrigan

Reuse the Delta Board workflow consumer if it exists. For a new registration,
use the exact workflow path and branch:

```sh
korrigan consumer register-workflow PROJECT_ID DeltaBoard \
  --repository yoannchaudet/delta-board --path .github/workflows/deploy.yml --branch main
```

Follow [Korrigan's repository subject procedure](https://github.com/yoannchaudet/korrigan/blob/main/docs/bootstrap.md#configure-the-repository-subject).
Save the existing GitHub OIDC settings and inventory other trusts first. The
custom subject affects **every OIDC job in the repository**. Both `workflow_ref`
and `job_workflow_ref`, in that order, must identify
`yoannchaudet/delta-board/.github/workflows/deploy.yml@refs/heads/main`.
Keep the Azure jobs directly in `deploy.yml`. Moving them into a reusable
workflow would change `job_workflow_ref` and break this trust.
Protect `main` and review changes to the workflow. The subject doesn't
restrict job names or environments.

1. Check the public IDs in the `env` block of `deploy.yml`. `AZURE_CLIENT_ID` and `AZURE_TENANT_ID` must match `korrigan consumer setup PROJECT_ID OBJECT_ID`. Use the **app subscription** for `AZURE_SUBSCRIPTION_ID`, not Korrigan's identity subscription. No GitHub environment, configuration variables, or client secret are needed.
2. Pause pushes to `main` until provisioning is complete. If disabled, run `gh workflow enable deploy.yml`. Run `gh workflow run deploy.yml --ref main -f verify_identity=true` and wait for `verify` to pass. This signs in without a subscription grant and skips deployment. If login fails, disable the workflow, restore the saved OIDC settings, and stop. Don't broaden the trust.
3. Replace `null` in `terraform.tfvars` with the quoted workflow **object ID**, not the client ID. Keep this value for subsequent plans. Review `./scripts/terraform.ps1 plan` before `./scripts/terraform.ps1 apply`. Expect an in-place app update, a custom role, and three assignments. Reject replacements. Verify `/health` and WebSockets again.
4. Confirm the workflow can read and update only this app and read its revisions. Azure app write access isn't limited to the image field. The workflow gets `Container Registry Repository Writer` and the app's system identity gets `Container Registry Repository Reader`, both conditioned on `delta-board` only. Wait for access to propagate before the first deployment.

## Deploy and recover

Review the changes since the hosted GHCR release. For the first deployment,
run `gh workflow run deploy.yml --ref main -f verify_identity=false`. After
the public smoke test passes, resume pushes to `main`. Each push deploys its
head commit. CI runs
without Azure permissions, checks the locally loaded image, then uploads that
image for the deployment job in the same run. Rerun all jobs if the one-day
artifact expires. Only this workflow should publish to
`acrmavensoulstudiowus2.azurecr.io/delta-board`.

The [Korrigan deploy action v1.0.1](https://github.com/yoannchaudet/korrigan-deploy-action/releases/tag/v1.0.1)
checks the `candidate` digest, waits for the latest revision to be ready,
then promotes `previous` and `current`. The public smoke test runs **after**
promotion. Inspect the run summary for the commit, revision, deployed digest,
and rollback digest. Check reconnect behavior and run Terraform plan again:
the deployed image alone must not cause drift.

- If the first cutover fails before `previous` exists, disable automatic deployments and use the operator account to restore the recorded GHCR image by digest on the existing app. Verify the public endpoint and reconcile the ACR tags before resuming.
- If a later smoke test fails, stop further pushes. Verify the recorded rollback digest still matches `previous`. Run **Deploy Delta Board** on `main` with verification unchecked and the full commit SHA of the previous image. The job tests that image and checks the version before redeploying it. A rollback doesn't revert Git. Revert the faulty change before the next deployment.
- If promotion was interrupted, compare the ready revision with both tags. Retry the same tested image to complete promotion. Don't assume a failed workflow restored the app.

Cleanup is part of deployment, not a separate schedule. `keep-images: '5'`
includes `current` and `previous`. Dry run reports eligible deletions without
removing tags or manifests. It **does deploy**. Check the logs for cleanup
warnings even on successful runs. After reviewing previews and rehearsing
rollback, enabling deletion requires a separate change to replace Writer with
`Container Registry Repository Contributor` under the same condition and set
`cleanup-dry-run` to `'false'`. Keep the app on Reader.

## Check the configuration without Azure

```sh
az bicep build --file infra/bootstrap/main.bicep --stdout > /dev/null
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform init -backend=false -lockfile=readonly
terraform -chdir=infra/terraform validate
terraform -chdir=infra/terraform test
```

These tests use mock Azure providers. They don't establish move eligibility
or replace the import-only plan against the actual resources.
