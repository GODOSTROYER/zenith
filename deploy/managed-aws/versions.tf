terraform {
  required_version = ">= 1.8.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.region
  # A wrong profile stops here instead of building the shared account in the wrong place.
  allowed_account_ids = [var.workload_account_id]
  default_tags {
    tags = { "zenith:baseline" = "true", "zenith:target" = var.managed_target_id }
  }
}
