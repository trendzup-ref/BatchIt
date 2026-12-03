/* eslint-disable react/prop-types */
import { AlertTriangleIcon } from "./Icons";

/**
 * Confirmation modal shown before rolling back a completed batch job.
 *
 * @param {object} props
 * @param {object|null} props.job - Job to confirm rollback for ({ id, name, totalItems, processedItems })
 * @param {boolean} [props.isSubmitting=false]
 * @param {function} props.onCancel
 * @param {function} props.onConfirm
 */
export function RollbackConfirmModal({ job, isSubmitting = false, onCancel, onConfirm }) {
  if (!job) return null;

  const affectedCount = job.processedItems ?? job.totalItems ?? 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rollback-modal-title"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: "100%",
        height: "100%",
        background: "rgba(0, 0, 0, 0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1200,
        backdropFilter: "blur(2px)",
      }}
    >
      <div
        style={{
          background: "#ffffff",
          padding: "28px",
          borderRadius: "12px",
          width: "460px",
          maxWidth: "92%",
          boxShadow: "0 15px 35px rgba(0,0,0,0.25)",
          textAlign: "center",
        }}
      >
        <div
          style={{
            width: "50px",
            height: "50px",
            background: "#fdf3d8",
            borderRadius: "50%",
            color: "#996b00",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            margin: "0 auto 16px auto",
          }}
        >
          <AlertTriangleIcon size={24} />
        </div>

        <h3 id="rollback-modal-title" style={{ margin: "0 0 8px 0", fontSize: "18px", color: "#202223" }}>
          Confirm Batch Rollback
        </h3>

        <p style={{ fontSize: "14px", color: "#6d7175", lineHeight: "1.5", margin: "0 0 20px 0" }}>
          Are you sure you want to roll back <strong>{job.name}</strong>?
          {affectedCount > 0 && (
            <> This will restore the original values for <strong>{affectedCount}</strong> item{affectedCount === 1 ? "" : "s"}.</>
          )}
        </p>

        <div style={{ display: "flex", justifyContent: "center", gap: "12px" }}>
          <s-button
            type="button"
            variant="secondary"
            onClick={onCancel}
            {...(isSubmitting ? { disabled: true } : {})}
          >
            Cancel
          </s-button>
          <s-button
            type="button"
            variant="primary"
            onClick={onConfirm}
            {...(isSubmitting ? { disabled: true } : {})}
          >
            {isSubmitting ? "Rolling Back..." : "Confirm Rollback"}
          </s-button>
        </div>
      </div>
    </div>
  );
}
