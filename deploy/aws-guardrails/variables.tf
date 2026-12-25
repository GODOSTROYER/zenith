variable "account_id" {
  description = "The AWS account that runs beta workloads. The module refuses to act on any other."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "Use the 12-digit account ID."
  }
}

variable "deploy_role_names" {
  description = "Zenith deploy roles in this account that lose the right to create paid resources when the budget is reached."
  type        = list(string)
  validation {
    condition     = length(var.deploy_role_names) > 0 && length(var.deploy_role_names) == length(distinct(var.deploy_role_names)) && alltrue([for r in var.deploy_role_names : can(regex("^ZenithDeployRole(-[a-z0-9-]{1,19})?$", r))])
    error_message = "Name at least one Zenith deploy role, such as ZenithDeployRole. Leave out paths and ARNs."
  }
}

variable "tagged_budget_usd" {
  description = "Monthly limit in USD for resources tagged zenith:managed=true."
  type        = number
  validation {
    condition     = var.tagged_budget_usd > 0
    error_message = "Set a limit above zero."
  }
}

variable "account_budget_usd" {
  description = "Monthly limit in USD for the whole account. It also covers costs AWS cannot attribute to a tag."
  type        = number
  validation {
    condition     = var.account_budget_usd > 0
    error_message = "Set a limit above zero."
  }
}

variable "warn_at_percent" {
  description = "Actual spend, as a percentage of a budget, that emails the operators."
  type        = number
  default     = 50
  validation {
    condition     = var.warn_at_percent > 0 && var.warn_at_percent < var.pause_at_percent
    error_message = "Warn before the pause: a percentage above 0 and below pause_at_percent."
  }
}

variable "pause_at_percent" {
  description = "Actual spend, as a percentage of a budget, that also tells Zenith to pause new dispatch. Keep it well below 100: billing data is hours old."
  type        = number
  default     = 70
  validation {
    condition     = var.pause_at_percent > 0 && var.pause_at_percent <= 90
    error_message = "Use a percentage up to 90, so that the pause comes before the deny action at 100."
  }
}

variable "alert_emails" {
  description = "Operators who are told about spend. AWS budgets accept up to ten."
  type        = list(string)
  validation {
    condition     = length(var.alert_emails) > 0 && length(var.alert_emails) <= 10
    error_message = "Name one to ten people."
  }
}

variable "zenith_alert_url" {
  description = "https://<your Zenith host>/api/internal/spend-alert. Leave empty until ZENITH_SPEND_ALERT_TOPIC_ARNS holds this module's topic, because Zenith confirms only a topic it knows."
  type        = string
  default     = ""
  validation {
    condition     = var.zenith_alert_url == "" || can(regex("^https://[a-z0-9.-]+/api/internal/spend-alert$", var.zenith_alert_url))
    error_message = "Use https://<host>/api/internal/spend-alert, or leave it empty."
  }
}

variable "activate_cost_allocation_tag" {
  description = "Turn on zenith:managed as a cost allocation tag. Only a management or standalone account can, and only after AWS has seen the tag on a resource."
  type        = bool
  default     = false
}
