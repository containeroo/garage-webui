import { useEffect, useRef, useState } from "react";
import { BucketTab, CredentialKind } from "../api/domain";
import { AdminOperation } from "../api/admin-operation";
import {
  errorMessage,
  get,
  type Bucket,
  type BucketDetails,
  type Session,
} from "../api/client";

/** useBucketDetails ignores late responses when the user opens another bucket or leaves the page. */
export function useBucketDetails(
  session: Session,
  setError: (message: string) => void,
) {
  const bucketRequest = useRef<AbortController | null>(null);
  const [details, setDetails] = useState<BucketDetails>();
  const [initialTab, setInitialTab] = useState<BucketTab>(BucketTab.Overview);
  useEffect(() => () => bucketRequest.current?.abort(), []);

  // closeBucket cancels pending detail loads before returning to workspace navigation.
  function closeBucket() {
    bucketRequest.current?.abort();
    setDetails(undefined);
  }

  /** showBucket loads the latest selected bucket and ignores cancelled detail requests. */
  async function showBucket(bucket: Bucket, tab: BucketTab = BucketTab.Browse) {
    bucketRequest.current?.abort();
    const controller = new AbortController();
    bucketRequest.current = controller;
    setInitialTab(session.mode === CredentialKind.S3 ? BucketTab.Browse : tab);
    try {
      const bucketDetails = await get<BucketDetails>(
        AdminOperation.GetBucketInfo,
        `?id=${encodeURIComponent(bucket.id)}`,
        { signal: controller.signal },
      );
      if (!controller.signal.aborted) setDetails(bucketDetails);
    } catch (e) {
      if (!controller.signal.aborted) setError(errorMessage(e));
    }
  }
  return { details, setDetails, initialTab, showBucket, closeBucket };
}
