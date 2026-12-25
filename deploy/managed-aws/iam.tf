locals {
  policy_vars = {
    account_id         = var.workload_account_id
    region             = var.region
    managed_target_id  = var.managed_target_id
    vpc_id             = aws_vpc.main.id
    build_bucket_arn   = aws_s3_bucket.builds.arn
    listener_arn       = aws_lb_listener.https.arn
    listener_rule_arn  = replace(aws_lb_listener.https.arn, ":listener/", ":listener-rule/")
    platform_builder   = aws_ecr_repository.platform["builder"].arn
    run_boundary_arn   = "arn:aws:iam::${var.workload_account_id}:policy/ZenithManagedRunBoundary"
    build_boundary_arn = "arn:aws:iam::${var.workload_account_id}:policy/ZenithManagedBuildBoundary"
  }
}

resource "aws_iam_policy" "run_boundary" {
  name        = "ZenithManagedRunBoundary"
  description = "Most an app's execution role may ever do: its own image, logs and secrets"
  policy      = templatefile("${path.module}/policies/run-boundary.json.tftpl", local.policy_vars)
}

resource "aws_iam_policy" "build_boundary" {
  name        = "ZenithManagedBuildBoundary"
  description = "Most a build's execution role may ever do: the builder image and its own build log"
  policy      = templatefile("${path.module}/policies/build-boundary.json.tftpl", local.policy_vars)
}

resource "aws_iam_policy" "operator" {
  for_each    = toset(["workload", "platform"])
  name        = "ZenithManagedOperator-${each.value}"
  description = "Operator role, scoped to the environment named in the session tag"
  policy      = templatefile("${path.module}/policies/operator-${each.value}.json.tftpl", local.policy_vars)
}

resource "aws_iam_role" "operator" {
  name                 = "zenith-managed-operator"
  max_session_duration = 3600
  assume_role_policy = templatefile("${path.module}/policies/operator-trust.json.tftpl", {
    worker_role_arn   = var.control_plane_worker_role_arn
    external_id       = var.operator_external_id
    managed_target_id = var.managed_target_id
  })
}

resource "aws_iam_role_policy_attachment" "operator" {
  for_each   = aws_iam_policy.operator
  role       = aws_iam_role.operator.name
  policy_arn = each.value.arn
}

data "aws_iam_policy_document" "ecs_tasks" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.workload_account_id]
    }
  }
}

resource "aws_iam_role" "proxy" {
  name               = "zenith-managed-platform-proxy"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks.json
}

resource "aws_iam_role_policy" "proxy" {
  name = "proxy"
  role = aws_iam_role.proxy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"], Resource = aws_ecr_repository.platform["proxy"].arn },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.proxy.arn}:*" },
    ]
  })
}

data "aws_iam_policy_document" "flow_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["vpc-flow-logs.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.workload_account_id]
    }
  }
}

resource "aws_iam_role" "flow" {
  name               = "zenith-managed-platform-flow"
  assume_role_policy = data.aws_iam_policy_document.flow_trust.json
}

resource "aws_iam_role_policy" "flow" {
  name = "flow"
  role = aws_iam_role.flow.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"], Resource = "${aws_cloudwatch_log_group.flow.arn}:*" }]
  })
}
