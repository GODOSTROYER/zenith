import { useLocalSearchParams } from "expo-router";

import { ApprovalSheet } from "@/screens/approval/approval-sheet";

export default function ApprovalRoute() {
  const { approvalId } = useLocalSearchParams<{ approvalId: string }>();
  return <ApprovalSheet approvalId={approvalId} />;
}
