# Deploy Delta Board on Azure

On each push to `main`, the [deployment workflow](../.github/workflows/deploy.yml)
runs CI and passes the tested image to Korrigan. Korrigan deploys the image
by digest to [Delta Board](https://delta-board.mavensoul.studio). Once Azure
reports the revision ready, Korrigan updates the `previous` and `current` tags
in Azure Container Registry (ACR). The workflow then checks public HTTPS and
WebSocket connections. A failed check doesn't roll back the deployment.

For a new installation or a change to the workflow identity, see
[Set up Azure and Korrigan](AZURE_SETUP.md).

## Run the workflow manually

To check Azure sign-in without deploying, run:

```sh
gh workflow run deploy.yml --ref main -f verify_identity=true
```

To test and deploy the latest commit on `main`, run:

```sh
gh workflow run deploy.yml --ref main -f verify_identity=false
```

If the image artifact expires after one day, rerun all jobs for the latest
commit. Only this workflow should publish to `acrmavensoulstudiowus2.azurecr.io/delta-board`.

## Recover from a failed deployment

Pause pushes to `main`. Check the run summary for the commit, revision,
deployed digest, and rollback digest. If promotion stopped partway through,
compare the ready revision with both ACR tags before retrying the same image.

To roll back to the previous image:

1. Confirm that the `previous` tag matches the rollback digest in the run summary.
2. Run `gh workflow run deploy.yml --ref main -f verify_identity=false -f rollback_sha=PREVIOUS_COMMIT_SHA` with the full commit SHA of the previous image. The workflow tests the image and checks its version before deploying it.
3. Verify the [health endpoint](https://delta-board.mavensoul.studio/health) and WebSocket connections. Revert the faulty change in Git before the next deployment.

If `previous` doesn't exist yet, use the operator account to restore the
recorded GHCR `1.0.1` image by digest. Verify the public endpoint and reconcile
the ACR tags before resuming deployments.

## Manage image retention

Korrigan targets five images in `acrmavensoulstudiowus2.azurecr.io/delta-board`.
With distinct `current` and `previous` digests, it keeps both plus the three
newest eligible untagged images. After promotion, cleanup removes the temporary
`candidate` tag and deletes older eligible images. It skips active revisions,
tagged or locked images, and manifests that image indexes reference. The
repository can therefore contain more than five images. Tag any older image
you need to keep. Cleanup doesn't affect GHCR releases or the bootstrap image.

Manual deployments and rollbacks always preview cleanup. Pushes to `main`
also preview cleanup unless the GitHub Actions repository variable
`ACR_CLEANUP_ENABLED` is `true`. Preview mode still deploys and updates tags.

To enable automatic cleanup:

1. Check successful push runs for the expected public version, rollback digest,
   `Would remove` and `Would delete` messages, and cleanup warnings.
2. Pause pushes. With approval, [roll back](#recover-from-a-failed-deployment)
   and restore the original image using its commit SHA as the new `rollback_sha`.
   Verify both public checks and confirm that the digests swap back.
3. Review the [Terraform plan](#maintain-the-infrastructure). For an existing
   Writer grant, expect only a replacement with `Container Registry Repository Contributor`
   for the workflow. Keep the app on `Container Registry Repository Reader`.
   Both grants must match only `delta-board`. Get approval before applying.
4. After the grant takes effect and you have approval for deletion, run
   `gh variable set ACR_CLEANUP_ENABLED --body true`. Resume pushes and check
   the next run's deletion count and logs. Cleanup runs before the public
   smoke test. A cleanup warning doesn't fail the deployment.

To return future runs to preview mode, run
`gh variable set ACR_CLEANUP_ENABLED --body false`. This doesn't revoke access
or restore deleted images.

## Maintain the infrastructure

Terraform manages `rg-delta-board` and the app inside it. Korrigan controls
the running image, so a new image alone shouldn't change the Terraform plan.
Keep the `delta-board-foundation` subscription deployment record. The
[Terraform wrapper](../scripts/terraform.ps1) uses its outputs to find
`delta-board.tfstate` in `rg-delta-board-foundation`. If state is missing,
recover it before applying changes.

Use PowerShell 7.4 or later, Azure CLI, and Terraform 1.11 or later in the
1.x series. In `infra/terraform/terraform.tfvars`, set `deployment_principal_id`
to the [workflow identity's object ID](AZURE_SETUP.md#existing-deployment)
in UUID format, not its client ID. Terraform rejects `null`.

From the repository root, sign in and review the plan:

```powershell
az login
./scripts/terraform.ps1 plan
```

If your state still uses indexed addresses, the plan shows Terraform moving
`azurerm_role_definition.deploy[0]` and `azurerm_role_assignment.deploy[0]`
to the same addresses without `[0]`. These moves don't replace Azure resources.

If the plan matches the intended changes, run `./scripts/terraform.ps1 apply`
and review the plan again before confirming.

## Check the configuration without Azure

```sh
az bicep build --file infra/bootstrap/main.bicep --stdout > /dev/null
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform init -backend=false -lockfile=readonly
terraform -chdir=infra/terraform validate
terraform -chdir=infra/terraform test
```

The Terraform tests use mock Azure providers. They don't replace a plan
against the live infrastructure.
