output "spend_alert_topic_arn" {
  description = "Set ZENITH_SPEND_ALERT_TOPIC_ARNS to this on the Zenith web app, then set zenith_alert_url and apply again."
  value       = aws_sns_topic.spend.arn
}

output "spend_stop_policy_arn" {
  description = "Detach this from the deploy roles after spend has been reviewed."
  value       = aws_iam_policy.spend_stop.arn
}
