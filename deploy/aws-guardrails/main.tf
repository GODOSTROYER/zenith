# Spend guardrails for an account that runs Zenith beta workloads.
#
# This is a tripwire, not a hard cap. AWS billing data is updated a few times a day, so real spend is ahead of every
# budget here, and nothing in this module stops a resource that is already running. See README.md.

data "aws_caller_identity" "current" {
  lifecycle {
    postcondition {
      condition     = self.account_id == var.account_id
      error_message = "These credentials are for a different account than account_id."
    }
  }
}

locals {
  account_id = data.aws_caller_identity.current.account_id
  tags       = { "zenith:bootstrap" = "true" }

  budgets = {
    tagged  = { name = "zenith-beta-tagged", limit = var.tagged_budget_usd, filters = ["user:zenith:managed$true"] }
    account = { name = "zenith-beta-account", limit = var.account_budget_usd, filters = [] }
  }
}

# ------------------------------------------------------------------ alerts
# Only budgets in this account may publish. Zenith accepts version 2 (SHA-256) signatures only.
resource "aws_sns_topic" "spend" {
  name              = "zenith-spend-alerts"
  signature_version = 2
  tags              = local.tags
}

resource "aws_sns_topic_policy" "spend" {
  arn = aws_sns_topic.spend.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "BudgetsPublish"
      Effect    = "Allow"
      Principal = { Service = "budgets.amazonaws.com" }
      Action    = "SNS:Publish"
      Resource  = aws_sns_topic.spend.arn
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:budgets::${local.account_id}:*" }
      }
    }]
  })
}

resource "aws_sns_topic_subscription" "zenith" {
  count = var.zenith_alert_url == "" ? 0 : 1

  topic_arn                       = aws_sns_topic.spend.arn
  protocol                        = "https"
  endpoint                        = var.zenith_alert_url
  endpoint_auto_confirms          = true
  confirmation_timeout_in_minutes = 5
  raw_message_delivery            = false
}

# ----------------------------------------------------------------- budgets
resource "aws_ce_cost_allocation_tag" "managed" {
  count = var.activate_cost_allocation_tag ? 1 : 0

  tag_key = "zenith:managed"
  status  = "Active"
}

resource "aws_budgets_budget" "spend" {
  for_each = local.budgets

  account_id   = local.account_id
  name         = each.value.name
  budget_type  = "COST"
  limit_amount = tostring(each.value.limit)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "cost_filter" {
    for_each = length(each.value.filters) > 0 ? [each.value.filters] : []
    content {
      name   = "TagKeyValue"
      values = cost_filter.value
    }
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = var.warn_at_percent
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.alert_emails
  }

  # A forecast is a guess early in the month, so it tells people but never pauses anything.
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = var.pause_at_percent
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.alert_emails
    subscriber_sns_topic_arns  = [aws_sns_topic.spend.arn]
  }

  depends_on = [aws_sns_topic_policy.spend]
}

# ------------------------------------------------------------- deny action
# At 100% AWS attaches this policy to the deploy roles by itself. It denies creating paid resources and leaves updates,
# rollback and deletion alone. Zenith cannot detach it: its deploy role may not change itself.
resource "aws_iam_policy" "spend_stop" {
  name        = "ZenithSpendStop"
  description = "Denies creating paid resources. Teardown and rollback keep working. Attached by AWS Budgets."
  policy      = file("${path.module}/spend-stop-policy.json")
  tags        = local.tags
}

resource "aws_iam_role" "spend_stop" {
  name = "ZenithSpendStopExecution"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "budgets.amazonaws.com" }
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:budgets::${local.account_id}:budget/zenith-beta-*" }
      }
    }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy" "spend_stop" {
  name = "AttachSpendStopToDeployRoles"
  role = aws_iam_role.spend_stop.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
      Resource  = [for r in var.deploy_role_names : "arn:aws:iam::${local.account_id}:role/${r}"]
      Condition = { ArnEquals = { "iam:PolicyARN" = aws_iam_policy.spend_stop.arn } }
    }]
  })
}

resource "aws_budgets_budget_action" "spend_stop" {
  for_each = aws_budgets_budget.spend

  account_id         = local.account_id
  budget_name        = each.value.name
  action_type        = "APPLY_IAM_POLICY"
  approval_model     = "AUTOMATIC"
  notification_type  = "ACTUAL"
  execution_role_arn = aws_iam_role.spend_stop.arn

  action_threshold {
    action_threshold_type  = "PERCENTAGE"
    action_threshold_value = 100
  }

  definition {
    iam_action_definition {
      policy_arn = aws_iam_policy.spend_stop.arn
      roles      = var.deploy_role_names
    }
  }

  dynamic "subscriber" {
    for_each = var.alert_emails
    content {
      address           = subscriber.value
      subscription_type = "EMAIL"
    }
  }

  depends_on = [aws_iam_role_policy.spend_stop]
}
