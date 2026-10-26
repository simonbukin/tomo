import { SkeletonRows } from "../../components/ui";

export function ReviewsLoading() {
  return <SkeletonRows count={6} label="loading reviews" />;
}
