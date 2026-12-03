/**
 * Downloads a job's before/after audit export using authenticated fetch()
 * so Shopify App Bridge attaches the embedded session token header.
 *
 * @param {string} jobId
 * @param {"csv"|"jsonl"} [format="csv"]
 */
export async function downloadJobAuditExport(jobId, format = "csv") {
  const response = await fetch(`/api/jobs/${jobId}/export?format=${encodeURIComponent(format)}`);

  if (!response.ok) {
    let message = `Export failed (${response.status})`;
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }

  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || `batch_audit_${String(jobId).slice(0, 8)}.${format}`;

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
