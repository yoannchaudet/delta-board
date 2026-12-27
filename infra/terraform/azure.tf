resource "azurerm_resource_group" "workload" {
  name     = "rg-delta-board"
  location = "westus2"

  lifecycle {
    prevent_destroy = true
  }
}

locals {
  hostname = "delta-board.mavensoul.studio"
}

resource "azurerm_log_analytics_workspace" "logs" {
  name                = "workspace-eltaoardqxye"
  resource_group_name = azurerm_resource_group.workload.name
  location            = azurerm_resource_group.workload.location
  sku                 = "PerGB2018"
  retention_in_days   = 30

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_container_app_environment" "host" {
  name                       = "delta-board"
  resource_group_name        = azurerm_resource_group.workload.name
  location                   = azurerm_resource_group.workload.location
  logs_destination           = "log-analytics"
  log_analytics_workspace_id = azurerm_log_analytics_workspace.logs.id

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_container_app" "board" {
  name                         = "delta-board"
  resource_group_name          = azurerm_resource_group.workload.name
  container_app_environment_id = azurerm_container_app_environment.host.id
  revision_mode                = "Single"
  max_inactive_revisions       = 100

  dynamic "identity" {
    for_each = local.deploy ? [1] : []
    content {
      type = "SystemAssigned"
    }
  }

  dynamic "registry" {
    for_each = local.deploy ? [1] : []
    content {
      server   = "${local.registry_name}.azurecr.io"
      identity = "system"
    }
  }

  ingress {
    external_enabled           = true
    allow_insecure_connections = false
    target_port                = 8080
    transport                  = local.deploy ? "http" : "auto"

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 0
    max_replicas = 1

    # The app needs a public image until its identity has ACR pull access.
    container {
      name   = "delta-board"
      image  = "ghcr.io/yoannchaudet/delta-board:1.0.1"
      cpu    = 0.5
      memory = "1Gi"

      dynamic "startup_probe" {
        for_each = local.deploy ? [1] : []
        content {
          transport = "HTTP"
          port      = 8080
          path      = "/health"
        }
      }

      dynamic "readiness_probe" {
        for_each = local.deploy ? [1] : []
        content {
          transport = "HTTP"
          port      = 8080
          path      = "/health"
        }
      }
    }
  }

  lifecycle {
    prevent_destroy = true
    # The deployment workflow owns the image after creation.
    ignore_changes = [template[0].container[0].image]
  }
}

resource "azurerm_container_app_custom_domain" "board" {
  name             = local.hostname
  container_app_id = azurerm_container_app.board.id

  lifecycle {
    prevent_destroy = true
    # Azure maintains the existing managed certificate binding.
    ignore_changes = [certificate_binding_type, container_app_environment_certificate_id]
  }
}

resource "azurerm_container_app_environment_managed_certificate" "board" {
  name                         = "mc-delta-board-delta-board-mave-7343"
  container_app_environment_id = azurerm_container_app_environment.host.id
  subject_name                 = azurerm_container_app_custom_domain.board.name
  domain_control_validation    = "CNAME"

  lifecycle {
    prevent_destroy = true
  }
}
