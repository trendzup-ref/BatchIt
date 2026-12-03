import {
  STAGED_UPLOADS_CREATE_MUTATION,
  BULK_OPERATION_RUN_MUTATION,
  CURRENT_BULK_OPERATION_QUERY,
  CANCEL_BULK_OPERATION_MUTATION,
} from "../graphql/mutations";

/**
 * Step 1: Request staged upload URL from Shopify
 */
export async function createStagedUpload(admin, filename = "bulk_mutation.jsonl") {
  const response = await admin.graphql(STAGED_UPLOADS_CREATE_MUTATION, {
    variables: {
      input: [
        {
          filename,
          mimeType: "text/jsonl",
          httpMethod: "POST",
          resource: "BULK_MUTATION_VARIABLES",
        },
      ],
    },
  });

  const json = await response.json();
  const target = json.data?.stagedUploadsCreate?.stagedTargets?.[0];

  if (!target) {
    const errors = json.data?.stagedUploadsCreate?.userErrors || [];
    throw new Error(
      `Failed to create staged upload: ${errors.map((e) => e.message).join(", ") || "Unknown error"}`
    );
  }

  return target;
}

/**
 * Step 2: Upload JSONL contents directly to Shopify's staged upload target (Google Cloud Storage)
 *
 * @param {object} stagedTarget - Result of createStagedUpload
 * @param {string|Array<object>} jsonlData - String of JSONL or array of objects to format into lines
 */
export async function uploadJsonlToStagedTarget(stagedTarget, jsonlData) {
  const content = Array.isArray(jsonlData)
    ? jsonlData.map((row) => JSON.stringify(row)).join("\n")
    : jsonlData;

  const formData = new FormData();

  // Parameters returned by Shopify must be appended first in exact order
  for (const param of stagedTarget.parameters) {
    formData.append(param.name, param.value);
  }

  // File blob is appended last
  const blob = new Blob([content], { type: "text/jsonl" });
  formData.append("file", blob, "bulk_mutation.jsonl");

  const uploadResponse = await fetch(stagedTarget.url, {
    method: "POST",
    body: formData,
  });

  if (!uploadResponse.ok) {
    const errorText = await uploadResponse.text();
    throw new Error(`Staged upload to storage failed (${uploadResponse.status}): ${errorText}`);
  }

  // The resourceUrl or key is passed to bulkOperationRunMutation
  const keyParam = stagedTarget.parameters.find((p) => p.name === "key");
  return keyParam ? keyParam.value : stagedTarget.resourceUrl;
}

/**
 * Step 3: Trigger the bulk operation on Shopify's servers
 *
 * @param {object} admin - Shopify Admin GraphQL client
 * @param {string} mutationString - Single line GraphQL mutation to execute per row
 * @param {string} stagedUploadPath - Key / path returned from upload step
 */
export async function runBulkMutation(admin, mutationString, stagedUploadPath) {
  const response = await admin.graphql(BULK_OPERATION_RUN_MUTATION, {
    variables: {
      mutation: mutationString,
      stagedUploadPath,
    },
  });

  const json = await response.json();
  const result = json.data?.bulkOperationRunMutation;

  if (result?.userErrors && result.userErrors.length > 0) {
    throw new Error(
      `Failed to start bulk operation: ${result.userErrors.map((e) => e.message).join(", ")}`
    );
  }

  return result?.bulkOperation;
}

/**
 * Helper to check current bulk operation status
 */
export async function getCurrentBulkOperation(admin) {
  const response = await admin.graphql(CURRENT_BULK_OPERATION_QUERY);
  const json = await response.json();
  return json.data?.currentBulkOperation;
}

/**
 * Cancel a running bulk operation if needed
 */
export async function cancelBulkOperation(admin, id) {
  const response = await admin.graphql(CANCEL_BULK_OPERATION_MUTATION, {
    variables: { id },
  });
  const json = await response.json();
  return json.data?.bulkOperationCancel?.bulkOperation;
}
