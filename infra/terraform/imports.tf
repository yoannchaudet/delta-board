locals {
  app_id = "${data.azurerm_resource_group.workload.id}/providers/Microsoft.App/containerApps/delta-board"
  env_id = "${data.azurerm_resource_group.workload.id}/providers/Microsoft.App/managedEnvironments/delta-board"
}

import {
  to = azurerm_log_analytics_workspace.logs
  id = "${data.azurerm_resource_group.workload.id}/providers/Microsoft.OperationalInsights/workspaces/workspace-eltaoardqxye"
}

import {
  to = azurerm_container_app_environment.host
  id = local.env_id
}

import {
  to = azurerm_container_app.board
  id = local.app_id
}

import {
  to = azurerm_container_app_custom_domain.board
  id = "${local.app_id}/customDomainName/${local.hostname}"
}

import {
  to = azurerm_container_app_environment_managed_certificate.board
  id = "${local.env_id}/managedCertificates/mc-delta-board-delta-board-mave-7343"
}
