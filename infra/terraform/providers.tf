terraform {
  required_version = ">= 1.10, < 2.0"

  backend "azurerm" {
    use_azuread_auth = true
    use_cli          = true
    use_oidc         = false
    container_name   = "tfstate"
    key              = "delta-board.tfstate"
  }

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.15"
    }
  }
}

provider "azurerm" {
  use_cli  = true
  use_oidc = false
  features {}
}

provider "azurerm" {
  alias           = "registry"
  subscription_id = var.registry_subscription_id
  use_cli         = true
  use_oidc        = false
  features {}
}

variable "registry_subscription_id" {
  type        = string
  description = "Subscription hosting the shared West US 2 registry."
}
