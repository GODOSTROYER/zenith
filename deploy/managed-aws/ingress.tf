resource "aws_acm_certificate" "apps" {
  domain_name       = "*.${var.app_domain}"
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
    precondition {
      condition     = join(".", slice(reverse(split(".", var.app_domain)), 0, 2)) != join(".", slice(reverse(split(".", var.control_plane_domain)), 0, 2))
      error_message = "app_domain must be a different registrable domain from control_plane_domain."
    }
  }
}

resource "aws_route53_record" "certificate" {
  for_each = { for o in aws_acm_certificate.apps.domain_validation_options : o.domain_name => o }
  zone_id  = var.app_zone_id
  name     = each.value.resource_record_name
  type     = each.value.resource_record_type
  records  = [each.value.resource_record_value]
  ttl      = 300
}

resource "aws_acm_certificate_validation" "apps" {
  certificate_arn         = aws_acm_certificate.apps.arn
  validation_record_fqdns = [for r in aws_route53_record.certificate : r.fqdn]
}

# One wildcard record. A host with no rule reaches the load balancer and is refused there, so DNS never points at a
# deleted resource that someone else could claim.
resource "aws_route53_record" "apps" {
  zone_id = var.app_zone_id
  name    = "*.${var.app_domain}"
  type    = "A"
  alias {
    name                   = aws_lb.apps.dns_name
    zone_id                = aws_lb.apps.zone_id
    evaluate_target_health = false
  }
}

resource "aws_lb" "apps" {
  name                       = "zenith-managed-apps"
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.load_balancer.id]
  subnets                    = aws_subnet.public[*].id
  drop_invalid_header_fields = true
  desync_mitigation_mode     = "strictest"
  enable_deletion_protection = true
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.apps.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.apps.certificate_arn

  # Zenith refuses to write any host rule unless this default is a refusal.
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}
