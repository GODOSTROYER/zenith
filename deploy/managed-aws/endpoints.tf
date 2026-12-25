# Endpoint policies admit only identities of this account, so a program that brings its own AWS keys cannot use our
# private path to reach its own account.

resource "aws_vpc_endpoint" "interface" {
  for_each            = toset(["ecr.api", "ecr.dkr", "logs", "secretsmanager"])
  vpc_id              = aws_vpc.main.id
  service_name        = "com.amazonaws.${var.region}.${each.value}"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true
  subnet_ids          = slice(aws_subnet.endpoint[*].id, 0, var.endpoint_zone_count)
  security_group_ids  = [aws_security_group.endpoint.id]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = "*"
      Action    = "*"
      Resource  = "*"
      Condition = { StringEquals = { "aws:PrincipalAccount" = var.workload_account_id } }
    }]
  })
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [aws_route_table.private.id, aws_route_table.public.id]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "ImageLayers"
        Effect    = "Allow"
        Principal = "*"
        Action    = "s3:GetObject"
        Resource  = "arn:aws:s3:::prod-${var.region}-starport-layer-bucket/*"
      },
      {
        Sid       = "BuildObjects"
        Effect    = "Allow"
        Principal = "*"
        Action    = ["s3:GetObject", "s3:PutObject"]
        Resource  = "${aws_s3_bucket.builds.arn}/builds/*"
        Condition = { StringEquals = { "aws:PrincipalAccount" = var.workload_account_id } }
      },
    ]
  })
}

# The network's resolver answers only for the endpoints above and the proxy. Everything else gets an empty answer.
resource "aws_route53_resolver_firewall_domain_list" "allowed" {
  name = "zenith-managed-allowed"
  domains = [
    "api.ecr.${var.region}.amazonaws.com",
    "*.dkr.ecr.${var.region}.amazonaws.com",
    "logs.${var.region}.amazonaws.com",
    "secretsmanager.${var.region}.amazonaws.com",
    "${aws_s3_bucket.builds.bucket}.s3.${var.region}.amazonaws.com",
    "prod-${var.region}-starport-layer-bucket.s3.${var.region}.amazonaws.com",
    local.proxy_name,
  ]
}

resource "aws_route53_resolver_firewall_domain_list" "everything" {
  name    = "zenith-managed-everything"
  domains = ["*."]
}

resource "aws_route53_resolver_firewall_rule_group" "main" {
  name = "zenith-managed"
}

resource "aws_route53_resolver_firewall_rule" "allow" {
  name                    = "allow-endpoints"
  action                  = "ALLOW"
  firewall_domain_list_id = aws_route53_resolver_firewall_domain_list.allowed.id
  firewall_rule_group_id  = aws_route53_resolver_firewall_rule_group.main.id
  priority                = 100
}

resource "aws_route53_resolver_firewall_rule" "block" {
  name                    = "block-everything-else"
  action                  = "BLOCK"
  block_response          = "NODATA"
  firewall_domain_list_id = aws_route53_resolver_firewall_domain_list.everything.id
  firewall_rule_group_id  = aws_route53_resolver_firewall_rule_group.main.id
  priority                = 200
}

resource "aws_route53_resolver_firewall_rule_group_association" "main" {
  name                   = "zenith-managed"
  firewall_rule_group_id = aws_route53_resolver_firewall_rule_group.main.id
  priority               = 101
  vpc_id                 = aws_vpc.main.id
}

resource "aws_route53_resolver_firewall_config" "closed" {
  resource_id        = aws_vpc.main.id
  firewall_fail_open = "DISABLED"
}
