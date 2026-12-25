resource "aws_s3_bucket" "builds" {
  bucket = "zenith-managed-builds-${var.workload_account_id}-${var.region}"
}

resource "aws_s3_bucket_public_access_block" "builds" {
  bucket                  = aws_s3_bucket.builds.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_account_public_access_block" "account" {
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "builds" {
  bucket = aws_s3_bucket.builds.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "builds" {
  bucket = aws_s3_bucket.builds.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Sources and build outputs are hand-offs, not storage. No versioning, so a delete is a delete.
resource "aws_s3_bucket_lifecycle_configuration" "builds" {
  bucket = aws_s3_bucket.builds.id
  rule {
    id     = "expire"
    status = "Enabled"
    filter {
      prefix = "builds/"
    }
    expiration {
      days = 2
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_s3_bucket_policy" "builds" {
  bucket = aws_s3_bucket.builds.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "TlsOnly"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.builds.arn, "${aws_s3_bucket.builds.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
      {
        Sid       = "ThisAccountOnly"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.builds.arn, "${aws_s3_bucket.builds.arn}/*"]
        Condition = { StringNotEquals = { "aws:PrincipalAccount" = var.workload_account_id } }
      },
    ]
  })
}

resource "aws_ecr_repository" "platform" {
  for_each             = toset(["builder", "proxy"])
  name                 = "zenith-managed-platform/${each.value}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
}

# ---------------------------------------------------------------- egress proxy

resource "aws_security_group" "proxy" {
  name        = "zenith-managed-build-proxy"
  description = "Build tasks in; HTTPS, DNS and the image endpoints out"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "proxy" {
  security_group_id            = aws_security_group.proxy.id
  referenced_security_group_id = aws_security_group.build.id
  ip_protocol                  = "tcp"
  from_port                    = local.proxy_port
  to_port                      = local.proxy_port
}

# The proxy itself refuses private destinations after it resolves a name.
resource "aws_vpc_security_group_egress_rule" "proxy_https" {
  security_group_id = aws_security_group.proxy.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "proxy_dns" {
  for_each          = { for pair in setproduct(var.proxy_resolvers, ["udp", "tcp"]) : "${pair[0]}-${pair[1]}" => pair }
  security_group_id = aws_security_group.proxy.id
  cidr_ipv4         = "${each.value[0]}/32"
  ip_protocol       = each.value[1]
  from_port         = 53
  to_port           = 53
}

resource "aws_service_discovery_private_dns_namespace" "internal" {
  name = "zenith-managed.internal"
  vpc  = aws_vpc.main.id
}

resource "aws_service_discovery_service" "proxy" {
  name = "build-proxy"
  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.internal.id
    routing_policy = "MULTIVALUE"
    dns_records {
      type = "A"
      ttl  = 10
    }
  }
}

resource "aws_cloudwatch_log_group" "proxy" {
  name              = "/zenith-managed-platform/build-proxy"
  retention_in_days = 14
}

resource "aws_ecs_cluster" "platform" {
  name = "zenith-managed-platform"
}

resource "aws_ecs_task_definition" "proxy" {
  count                    = var.proxy_image == "" ? 0 : 1
  family                   = "zenith-managed-platform-proxy"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.proxy.arn
  container_definitions = jsonencode([{
    name                   = "proxy"
    image                  = var.proxy_image
    essential              = true
    user                   = "65532:65532"
    readonlyRootFilesystem = true
    linuxParameters        = { capabilities = { drop = ["ALL"] } }
    portMappings           = [{ containerPort = local.proxy_port, protocol = "tcp" }]
    environment = [
      { name = "ZENITH_PROXY_LISTEN", value = ":${local.proxy_port}" },
      { name = "ZENITH_PROXY_HOSTS", value = join(",", sort(var.build_allowed_hosts)) },
      { name = "ZENITH_PROXY_RESOLVERS", value = join(",", var.proxy_resolvers) },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.proxy.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "proxy"
      }
    }
  }])
}

resource "aws_ecs_service" "proxy" {
  count           = var.proxy_image == "" ? 0 : 1
  name            = "build-proxy"
  cluster         = aws_ecs_cluster.platform.id
  task_definition = aws_ecs_task_definition.proxy[0].arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.proxy.id]
    assign_public_ip = true
  }
  service_registries {
    registry_arn = aws_service_discovery_service.proxy.arn
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
}
