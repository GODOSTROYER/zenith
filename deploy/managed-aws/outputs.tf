output "platform_repositories" {
  description = "Push the builder and proxy images here, then set builder_image and proxy_image to their digests."
  value       = { for k, r in aws_ecr_repository.platform : k => r.repository_url }
}

output "zenith_managed_target" {
  description = "Value of ZENITH_MANAGED_AWS_TARGET (tofu output -json zenith_managed_target). Null until both images are set. Nothing in it is secret."
  value = var.builder_image == "" || var.proxy_image == "" ? null : {
    version                     = 1
    managedTargetId             = var.managed_target_id
    region                      = var.region
    controlPlaneAccountId       = split(":", var.control_plane_worker_role_arn)[4]
    workloadAccountId           = var.workload_account_id
    operatorRoleArn             = aws_iam_role.operator.arn
    operatorExternalId          = var.operator_external_id
    runBoundaryArn              = aws_iam_policy.run_boundary.arn
    buildBoundaryArn            = aws_iam_policy.build_boundary.arn
    vpcId                       = aws_vpc.main.id
    appSubnetIds                = aws_subnet.app[*].id
    buildSubnetIds              = aws_subnet.build[*].id
    buildSecurityGroupId        = aws_security_group.build.id
    endpointSecurityGroupId     = aws_security_group.endpoint.id
    loadBalancerSecurityGroupId = aws_security_group.load_balancer.id
    s3PrefixListId              = data.aws_ec2_managed_prefix_list.s3.id
    loadBalancerArn             = aws_lb.apps.arn
    httpsListenerArn            = aws_lb_listener.https.arn
    appDomain                   = var.app_domain
    controlPlaneDomain          = var.control_plane_domain
    buildBucket                 = aws_s3_bucket.builds.bucket
    builderImage                = var.builder_image
    buildProxyUrl               = "http://${local.proxy_name}:${local.proxy_port}"
    buildEgressDigest           = sha256(join("\n", sort(distinct(var.build_allowed_hosts))))
  }
}
