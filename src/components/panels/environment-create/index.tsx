"use client";
/**
 * `environment-create` panel (25 Create environment, S9). Params: none.
 * The form lives next door so tests can inject the plan/apply runner.
 */
import type { PanelProps } from "@/components/panels/registry";
import { CreateEnvironmentForm } from "./create-form";

export default function EnvironmentCreatePanel({ close }: PanelProps) {
  return <CreateEnvironmentForm close={close} />;
}
