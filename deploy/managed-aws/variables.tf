variable "region" {
  description = "The one region managed environments run in."
  type        = string
  validation {
    condition     = contains(["us-east-1", "us-west-2", "eu-west-1", "eu-central-1", "ap-south-1", "ap-southeast-2"], var.region)
    error_message = "The region must be one Zenith supports."
  }
}

variable "workload_account_id" {
  description = "The AWS account that runs managed environments and nothing else."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.workload_account_id))
    error_message = "An AWS account id has 12 digits."
  }
}

variable "control_plane_worker_role_arn" {
  description = "Exact ARN of the execution worker's role in the control-plane account. Only this role may become the operator."
  type        = string
  validation {
    condition     = can(regex("^arn:aws:iam::[0-9]{12}:role/[A-Za-z0-9+=,.@_/-]+$", var.control_plane_worker_role_arn))
    error_message = "Give one role ARN, without wildcards."
  }
}

variable "operator_external_id" {
  description = "Random identifier the worker sends when it assumes the operator role."
  type        = string
  validation {
    condition     = can(regex("^[A-Za-z0-9_-]{16,128}$", var.operator_external_id))
    error_message = "Use 16 to 128 letters, digits, '_' or '-'."
  }
}

variable "managed_target_id" {
  description = "Short name of this target. Changing it moves every environment, so treat it as permanent."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9-]{0,40}$", var.managed_target_id))
    error_message = "Use lowercase letters, digits and '-'."
  }
}

variable "app_domain" {
  description = "Domain under which deployed apps are served, for example apps.example.net. It must be a different registrable domain from control_plane_domain."
  type        = string
}

variable "control_plane_domain" {
  description = "Domain of the Zenith control plane, used only to check that apps are served from another one."
  type        = string
}

variable "app_zone_id" {
  description = "Route 53 hosted zone in the workload account that is authoritative for app_domain."
  type        = string
}

variable "vpc_cidr" {
  description = "A /16 for the workload network."
  type        = string
  default     = "10.80.0.0/16"
  validation {
    condition     = can(regex("/16$", var.vpc_cidr)) && can(cidrsubnet(var.vpc_cidr, 8, 0))
    error_message = "Give a /16 network."
  }
}

variable "endpoint_zone_count" {
  description = "Zones that hold the private AWS endpoints. One is cheaper; two keeps apps starting if a zone fails."
  type        = number
  default     = 2
  validation {
    condition     = contains([1, 2], var.endpoint_zone_count)
    error_message = "Choose 1 or 2."
  }
}

variable "build_allowed_hosts" {
  description = "Hosts a build may reach on port 443 through the proxy. The default is the list customer-account builds use."
  type        = list(string)
  default = [
    "archive.ubuntu.com",
    "auth.docker.io",
    "deb.debian.org",
    "dl-cdn.alpinelinux.org",
    "files.pythonhosted.org",
    "index.crates.io",
    "production.cloudflare.docker.com",
    "proxy.golang.org",
    "pypi.org",
    "registry-1.docker.io",
    "registry.npmjs.org",
    "repo.maven.apache.org",
    "rubygems.org",
    "security.debian.org",
    "security.ubuntu.com",
    "static.crates.io",
    "sum.golang.org",
  ]
  validation {
    condition     = length(var.build_allowed_hosts) > 0 && alltrue([for h in var.build_allowed_hosts : can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,24}$", h))])
    error_message = "List exact lowercase host names, without wildcards, ports or addresses."
  }
}

variable "proxy_resolvers" {
  description = "Public DNS resolvers the proxy asks. The private network's own resolver answers only for AWS endpoints."
  type        = list(string)
  default     = ["1.1.1.1", "9.9.9.9"]
  validation {
    condition     = length(var.proxy_resolvers) > 0 && alltrue([for r in var.proxy_resolvers : can(cidrhost("${r}/32", 0))])
    error_message = "List IPv4 addresses."
  }
}

variable "builder_image" {
  description = "Builder image in this account's registry, pinned as <repository url>@sha256:<digest>. Empty until the first push."
  type        = string
  default     = ""
  validation {
    condition     = var.builder_image == "" || can(regex("^[0-9]{12}\\.dkr\\.ecr\\.[a-z0-9-]+\\.amazonaws\\.com/zenith-managed-platform/builder@sha256:[0-9a-f]{64}$", var.builder_image))
    error_message = "Pin the builder image by digest."
  }
}

variable "proxy_image" {
  description = "Egress proxy image in this account's registry, pinned by digest. Empty until the first push."
  type        = string
  default     = ""
  validation {
    condition     = var.proxy_image == "" || can(regex("^[0-9]{12}\\.dkr\\.ecr\\.[a-z0-9-]+\\.amazonaws\\.com/zenith-managed-platform/proxy@sha256:[0-9a-f]{64}$", var.proxy_image))
    error_message = "Pin the proxy image by digest."
  }
}
