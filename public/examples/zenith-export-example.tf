# Illustrative Zenith export. Not a drop-in configuration.
variable "ami_id" {
  description = "AMI for your selected AWS region"
  type        = string
}

resource "aws_instance" "web" {
  ami           = var.ami_id
  instance_type = "t3.micro"
  tags          = { Name = "web-server" }
}
