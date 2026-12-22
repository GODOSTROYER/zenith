/** Record removal is not infrastructure teardown or a reversible archive. */
export const RETAIN_CLOUD_RECORDS =
  "Keep these records. Deleting a record does not stop resources or charges. An operator must reconcile the infrastructure separately; verified cloud record removal is not available here.";
export const REMOVAL_UNKNOWN = "Record-removal eligibility is unavailable. Refresh before continuing.";

/** A true value permits a review, not a deletion. The server rechecks on execute. */
export interface RecordRemovalReview {
  project: boolean;
  environments: Record<string, boolean>;
}
