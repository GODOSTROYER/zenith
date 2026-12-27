data "aws_availability_zones" "available" {
  state = "available"
}

data "aws_ec2_managed_prefix_list" "s3" {
  name = "com.amazonaws.${var.region}.s3"
}

locals {
  zones          = slice(data.aws_availability_zones.available.names, 0, 2)
  public_cidrs   = [for i in range(2) : cidrsubnet(var.vpc_cidr, 8, i)]
  endpoint_cidrs = [for i in range(2) : cidrsubnet(var.vpc_cidr, 8, 8 + i)]
  app_cidrs      = [for i in range(2) : cidrsubnet(var.vpc_cidr, 4, 2 + i)]
  build_cidrs    = [for i in range(2) : cidrsubnet(var.vpc_cidr, 4, 6 + i)]
  proxy_port     = 3128
  proxy_name     = "build-proxy.zenith-managed.internal"
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "zenith-managed" }
}

# The default group must never carry traffic by accident.
resource "aws_default_security_group" "closed" {
  vpc_id = aws_vpc.main.id
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
}

resource "aws_subnet" "public" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = local.public_cidrs[count.index]
  availability_zone = local.zones[count.index]
  tags              = { Name = "zenith-managed-public-${count.index}" }
}

resource "aws_subnet" "endpoint" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = local.endpoint_cidrs[count.index]
  availability_zone = local.zones[count.index]
  tags              = { Name = "zenith-managed-endpoint-${count.index}" }
}

resource "aws_subnet" "app" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = local.app_cidrs[count.index]
  availability_zone = local.zones[count.index]
  tags              = { Name = "zenith-managed-app-${count.index}" }
}

resource "aws_subnet" "build" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = local.build_cidrs[count.index]
  availability_zone = local.zones[count.index]
  tags              = { Name = "zenith-managed-build-${count.index}" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

# No internet route and no NAT gateway: apps and builds can leave only through the endpoints or the proxy.
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
}

resource "aws_route_table_association" "public" {
  count          = 2
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "endpoint" {
  count          = 2
  subnet_id      = aws_subnet.endpoint[count.index].id
  route_table_id = aws_route_table.private.id
}

resource "aws_route_table_association" "app" {
  count          = 2
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.private.id
}

resource "aws_route_table_association" "build" {
  count          = 2
  subnet_id      = aws_subnet.build[count.index].id
  route_table_id = aws_route_table.private.id
}

# Second layer under the security groups: builds and apps cannot exchange a packet in either direction.
resource "aws_network_acl" "app" {
  vpc_id     = aws_vpc.main.id
  subnet_ids = aws_subnet.app[*].id

  dynamic "ingress" {
    for_each = local.build_cidrs
    content {
      rule_no    = 100 + ingress.key
      action     = "deny"
      protocol   = "-1"
      from_port  = 0
      to_port    = 0
      cidr_block = ingress.value
    }
  }
  ingress {
    rule_no    = 200
    action     = "allow"
    protocol   = "-1"
    from_port  = 0
    to_port    = 0
    cidr_block = "0.0.0.0/0"
  }
  dynamic "egress" {
    for_each = local.build_cidrs
    content {
      rule_no    = 100 + egress.key
      action     = "deny"
      protocol   = "-1"
      from_port  = 0
      to_port    = 0
      cidr_block = egress.value
    }
  }
  egress {
    rule_no    = 200
    action     = "allow"
    protocol   = "-1"
    from_port  = 0
    to_port    = 0
    cidr_block = "0.0.0.0/0"
  }
}

resource "aws_network_acl" "build" {
  vpc_id     = aws_vpc.main.id
  subnet_ids = aws_subnet.build[*].id

  dynamic "ingress" {
    for_each = local.app_cidrs
    content {
      rule_no    = 100 + ingress.key
      action     = "deny"
      protocol   = "-1"
      from_port  = 0
      to_port    = 0
      cidr_block = ingress.value
    }
  }
  ingress {
    rule_no    = 200
    action     = "allow"
    protocol   = "-1"
    from_port  = 0
    to_port    = 0
    cidr_block = "0.0.0.0/0"
  }
  dynamic "egress" {
    for_each = local.app_cidrs
    content {
      rule_no    = 100 + egress.key
      action     = "deny"
      protocol   = "-1"
      from_port  = 0
      to_port    = 0
      cidr_block = egress.value
    }
  }
  egress {
    rule_no    = 200
    action     = "allow"
    protocol   = "-1"
    from_port  = 0
    to_port    = 0
    cidr_block = "0.0.0.0/0"
  }
}

resource "aws_security_group" "load_balancer" {
  name        = "zenith-managed-load-balancer"
  description = "Public HTTPS in, app ports out to app subnets"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "load_balancer_https" {
  security_group_id = aws_security_group.load_balancer.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "load_balancer_apps" {
  count             = 2
  security_group_id = aws_security_group.load_balancer.id
  cidr_ipv4         = local.app_cidrs[count.index]
  ip_protocol       = "tcp"
  from_port         = 1024
  to_port           = 65535
}

resource "aws_security_group" "endpoint" {
  name        = "zenith-managed-endpoints"
  description = "Private AWS endpoints"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "endpoint" {
  for_each          = toset(concat(local.app_cidrs, local.build_cidrs, local.public_cidrs))
  security_group_id = aws_security_group.endpoint.id
  cidr_ipv4         = each.value
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_security_group" "build" {
  name        = "zenith-managed-build"
  description = "Build tasks: nothing in; endpoints, S3 and the proxy out"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_egress_rule" "build_endpoints" {
  security_group_id            = aws_security_group.build.id
  referenced_security_group_id = aws_security_group.endpoint.id
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
}

resource "aws_vpc_security_group_egress_rule" "build_s3" {
  security_group_id = aws_security_group.build.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.s3.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "build_proxy" {
  security_group_id            = aws_security_group.build.id
  referenced_security_group_id = aws_security_group.proxy.id
  ip_protocol                  = "tcp"
  from_port                    = local.proxy_port
  to_port                      = local.proxy_port
}

resource "aws_flow_log" "rejected" {
  vpc_id          = aws_vpc.main.id
  traffic_type    = "REJECT"
  log_destination = aws_cloudwatch_log_group.flow.arn
  iam_role_arn    = aws_iam_role.flow.arn
}

resource "aws_cloudwatch_log_group" "flow" {
  name              = "/zenith-managed-platform/flow"
  retention_in_days = 14
}
