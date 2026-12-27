variable "deployment_principal_id" {
  description = "Korrigan workflow identity object ID. Set explicitly to null for the initial import only."
  type        = string

  validation {
    condition     = var.deployment_principal_id == null || can(regex("^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$", var.deployment_principal_id))
    error_message = "Use the workflow's principal UUID or null for import."
  }
}

locals {
  deploy        = var.deployment_principal_id != null
  registry_name = "acrmavensoulstudiowus2"
  registry_id   = "/subscriptions/${var.registry_subscription_id}/resourceGroups/rg-mavensoul-registries/providers/Microsoft.ContainerRegistry/registries/${local.registry_name}"
}

resource "azurerm_role_definition" "deploy" {
  count = local.deploy ? 1 : 0
  name  = "Delta Board Container App Updater"
  scope = data.azurerm_resource_group.workload.id

  permissions {
    actions = [
      "Microsoft.App/containerApps/read",
      "Microsoft.App/containerApps/write",
      "Microsoft.App/containerApps/revisions/read",
    ]
  }
}

resource "azurerm_role_assignment" "deploy" {
  count              = local.deploy ? 1 : 0
  scope              = azurerm_container_app.board.id
  role_definition_id = azurerm_role_definition.deploy[0].role_definition_resource_id
  principal_id       = var.deployment_principal_id
  principal_type     = "ServicePrincipal"
}

resource "azurerm_role_assignment" "repository" {
  provider = azurerm.registry
  for_each = local.deploy ? {
    "Container Registry Repository Writer" = var.deployment_principal_id
    "Container Registry Repository Reader" = azurerm_container_app.board.identity[0].principal_id
  } : {}

  scope                = local.registry_id
  role_definition_name = each.key
  principal_id         = each.value
  principal_type       = "ServicePrincipal"
  condition_version    = "2.0"
  condition            = "@Request[Microsoft.ContainerRegistry/registries/repositories:name] StringEqualsIgnoreCase 'delta-board'"
}
