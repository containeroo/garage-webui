import { useState } from "react";
import { ArrowLeft, Trash2 } from "lucide-react";
import { AdminOperation } from "../api/admin-operation";
import { BucketTab, CredentialKind } from "../api/domain";
import {
  allows,
  short,
  type Session,
  type BucketDetails,
  type AccessKey,
} from "../api/client";
import type { BucketUsage } from "./use-bucket-usage";
import { UploadDialog } from "../objects/upload";
import { BucketObjects } from "../objects/browser";
import { BucketSettings } from "./settings";
import { BucketPermissions } from "./permissions";

/** BucketView keeps the selected tab and upload destination local to one bucket. */
export function BucketView({
  session,
  details,
  initialTab,
  keys,
  usage,
  backTo,
  onBack,
  onOperations,
  onUpdate,
  onReload,
  onGrant,
  onDelete,
}: {
  /** Current permissions. */
  session: Session;
  /** Selected bucket. */
  details: BucketDetails;
  /** Tab requested by the caller. */
  initialTab: BucketTab;
  /** Keys available for grants. */
  keys: AccessKey[];
  /** Latest counters for the bucket. */
  usage: BucketUsage;
  /** Label for the previous page. */
  backTo: string;
  /** Returns to the previous page. */
  onBack: () => void;
  /** Opens background operations. */
  onOperations: () => void;
  /** Replaces the current bucket details. */
  onUpdate: (bucket: BucketDetails) => void;
  /** Refreshes the workspace after a settings change. */
  onReload: () => void;
  /** Opens the grant dialog. */
  onGrant: () => void;
  /** Requests deletion of this bucket. */
  onDelete: () => void;
}) {
  const [bucketTab, setBucketTab] = useState(initialTab);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [objectsVersion, setObjectsVersion] = useState(0);
  const [uploadPrefix, setUploadPrefix] = useState("");

  return (
    <>
      {" "}
      <section className="panel bucket-details">
        <button className="text-button bucket-back" onClick={onBack}>
          <ArrowLeft size={16} /> Back to {backTo}
        </button>
        <div className="detail-top">
          <div>
            <h1>{details.globalAliases?.[0] || short(details.id)}</h1>
            <code>{details.id}</code>
          </div>
        </div>
        <div className="bucket-tabs" role="tablist" aria-label="Bucket views">
          {(
            [
              [BucketTab.Overview, "Overview"],
              [BucketTab.Permissions, "Permissions"],
              [BucketTab.Browse, "Browse"],
            ] as const
          )
            .filter(
              ([id]) =>
                session.mode === CredentialKind.Admin ||
                id === BucketTab.Browse,
            )
            .map(([id, label]) => (
              <button
                role="tab"
                aria-selected={bucketTab === id}
                className={bucketTab === id ? "active" : ""}
                key={id}
                onClick={() => setBucketTab(id)}
              >
                {label}
              </button>
            ))}
        </div>
        {bucketTab === BucketTab.Browse && (
          <BucketObjects
            key={details.id}
            bucketId={details.id}
            canDelete={true}
            enabled={session.uploadsEnabled}
            refreshVersion={objectsVersion}
            bucketUsage={usage}
            onFolderChange={setUploadPrefix}
            onOpenOperations={onOperations}
            directTransfersEnabled={session.directTransfersEnabled}
            onUpload={() => setUploadOpen(true)}
          />
        )}
        {bucketTab === BucketTab.Overview && (
          <BucketSettings
            key={details.id}
            bucket={details}
            session={session}
            onChanged={(bucket) => {
              onUpdate(bucket);
              onReload();
            }}
          />
        )}
        {bucketTab === BucketTab.Permissions && (
          <BucketPermissions
            key={details.id}
            bucket={details}
            keys={keys}
            session={session}
            onChanged={onUpdate}
            onAddAccess={onGrant}
          />
        )}
        {bucketTab === BucketTab.Overview &&
          allows(session, AdminOperation.DeleteBucket) && (
            <button className="delete-bucket" onClick={onDelete}>
              <Trash2 size={16} /> Delete bucket
            </button>
          )}
      </section>{" "}
      {uploadOpen && (
        <UploadDialog
          bucketId={details.id}
          initialPrefix={uploadPrefix}
          directTransfersEnabled={session.directTransfersEnabled}
          bucketName={details.globalAliases?.[0] || short(details.id)}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => setObjectsVersion((value) => value + 1)}
        />
      )}
    </>
  );
}
