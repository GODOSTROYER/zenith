# Offline: the AWS provider is mocked, so nothing here talks to AWS.
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-west-1:123456789012:zenith-spend-alerts" }
  }
  mock_resource "aws_iam_policy" {
    defaults = { arn = "arn:aws:iam::123456789012:policy/ZenithSpendStop" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/ZenithSpendStopExecution" }
  }
}

variables {
  account_id         = "123456789012"
  deploy_role_names  = ["ZenithDeployRole", "ZenithDeployRole-two"]
  tagged_budget_usd  = 100
  account_budget_usd = 150
  alert_emails       = ["operator@example.com"]
}

run "defaults" {
  command = apply

  assert {
    condition     = length(aws_budgets_budget_action.spend_stop) == 2 && alltrue([for a in aws_budgets_budget_action.spend_stop : a.approval_model == "AUTOMATIC" && a.notification_type == "ACTUAL" && toset(a.definition[0].iam_action_definition[0].roles) == toset(var.deploy_role_names)])
    error_message = "both budgets must attach the policy to every deploy role without approval"
  }
  assert {
    condition     = one(aws_budgets_budget.spend["tagged"].cost_filter).values == tolist(["user:zenith:managed$true"]) && length(aws_budgets_budget.spend["account"].cost_filter) == 0
    error_message = "one budget follows the Zenith tag and the other covers the whole account"
  }
  assert {
    condition     = alltrue([for b in aws_budgets_budget.spend : [for n in b.notification : n.threshold if length(coalesce(n.subscriber_sns_topic_arns, [])) > 0] == [70]])
    error_message = "only the pause threshold may reach Zenith"
  }
  assert {
    condition     = length(aws_sns_topic_subscription.zenith) == 0 && aws_sns_topic.spend.signature_version == 2
    error_message = "no subscription until the address is set; signatures must be SHA-256"
  }
}

run "subscribed" {
  command = plan
  variables {
    zenith_alert_url = "https://zenith.example.com/api/internal/spend-alert"
  }
  assert {
    condition     = one(aws_sns_topic_subscription.zenith).protocol == "https" && one(aws_sns_topic_subscription.zenith).raw_message_delivery == false
    error_message = "raw delivery would drop the signature"
  }
}

run "wrong_account" {
  command = plan
  variables {
    account_id = "999999999999"
  }
  expect_failures = [data.aws_caller_identity.current]
}

run "bad_input" {
  command = plan
  variables {
    deploy_role_names = ["Admin"]
    pause_at_percent  = 95
    zenith_alert_url  = "http://zenith.example.com/api/internal/spend-alert"
  }
  expect_failures = [var.deploy_role_names, var.pause_at_percent, var.zenith_alert_url]
}
