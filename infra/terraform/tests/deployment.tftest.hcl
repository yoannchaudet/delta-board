mock_provider "azurerm" {
  override_during = plan

  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg-delta-board"
      location = "westus2"
    }
  }

  mock_resource "azurerm_role_definition" {
    defaults = {
      role_definition_resource_id = "/subscriptions/11111111-1111-1111-1111-111111111111/providers/Microsoft.Authorization/roleDefinitions/33333333-3333-3333-3333-333333333333"
    }
  }
}

override_resource {
  target          = azurerm_log_analytics_workspace.logs
  override_during = plan
  values = {
    id = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg-delta-board/providers/Microsoft.OperationalInsights/workspaces/workspace-eltaoardqxye"
  }
}

override_resource {
  target          = azurerm_container_app_environment.host
  override_during = plan
  values = {
    id = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg-delta-board/providers/Microsoft.App/managedEnvironments/delta-board"
  }
}

override_resource {
  target          = azurerm_container_app.board
  override_during = plan
  values = {
    id       = "/subscriptions/11111111-1111-1111-1111-111111111111/resourceGroups/rg-delta-board/providers/Microsoft.App/containerApps/delta-board"
    identity = { principal_id = "22222222-2222-2222-2222-222222222222" }
  }
}

override_resource {
  target = azurerm_container_app_custom_domain.board
}

override_resource {
  target = azurerm_container_app_environment_managed_certificate.board
}

mock_provider "azurerm" {
  alias = "registry"
}

variables {
  registry_subscription_id = "44444444-4444-4444-4444-444444444444"
}

run "adopt_without_changing_access" {
  command = plan
  variables {
    deployment_principal_id = null
  }

  assert {
    condition = (
      length(azurerm_role_assignment.deploy) == 0 &&
      length(azurerm_role_assignment.repository) == 0 &&
      length(azurerm_container_app.board.registry) == 0 &&
      length(azurerm_container_app.board.identity) == 0 &&
      azurerm_container_app.board.ingress[0].transport == "auto"
    )
    error_message = "The import phase must not switch ingress or configure deployment access."
  }
}

run "deploy_with_repository_scoped_access" {
  command = plan
  variables {
    deployment_principal_id = "55555555-5555-5555-5555-555555555555"
  }

  assert {
    condition = (
      azurerm_role_assignment.deploy[0].scope == azurerm_container_app.board.id &&
      azurerm_role_assignment.deploy[0].principal_id == var.deployment_principal_id &&
      azurerm_role_assignment.repository["Container Registry Repository Writer"].principal_id == var.deployment_principal_id &&
      azurerm_role_assignment.repository["Container Registry Repository Reader"].principal_id == azurerm_container_app.board.identity[0].principal_id &&
      length(azurerm_role_assignment.repository) == 2 &&
      alltrue([for grant in azurerm_role_assignment.repository :
        grant.scope == "/subscriptions/${var.registry_subscription_id}/resourceGroups/rg-mavensoul-registries/providers/Microsoft.ContainerRegistry/registries/acrmavensoulstudiowus2" &&
        grant.condition == "@Request[Microsoft.ContainerRegistry/registries/repositories:name] StringEqualsIgnoreCase 'delta-board'"
      ])
    )
    error_message = "Only the workflow can publish. Both registry grants must be restricted to delta-board in the registry subscription."
  }
}
