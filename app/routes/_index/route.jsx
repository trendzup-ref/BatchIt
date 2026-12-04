import { useState } from "react";
import { redirect, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";
import styles from "./styles.module.css";

export const loader = async ({ request }) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export const action = async ({ request }) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

function cleanShopDomain(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .trim();
}

export default function IndexLandingPage() {
  const { showForm } = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const errors = actionData?.errors;
  const [shopDomain, setShopDomain] = useState("");

  const isSubmitting = navigation.state === "submitting";

  return (
    <div className={styles.index}>
      <div className={styles.container}>
        <div className={styles.heroCard}>
          <h1 className={styles.heading}>BatchIt</h1>
          <p className={styles.tagline}>
            Search, filter, bulk-edit, schedule flash sales, and automate your Shopify product
            catalog with before/after audit diffs and 1-click rollback.
          </p>

          {showForm && (
            <Form className={styles.form} method="post">
              <div className={styles.inputGroup}>
                <label className={styles.label} htmlFor="shop-domain-input">
                  Paste your Shopify store domain
                </label>
                <div className={styles.inputRow}>
                  <input
                    id="shop-domain-input"
                    className={`${styles.input} ${errors?.shop ? styles.inputError : ""}`}
                    type="text"
                    name="shop"
                    value={shopDomain}
                    onChange={(e) => setShopDomain(cleanShopDomain(e.target.value))}
                    placeholder="my-store.myshopify.com"
                    autoComplete="url"
                    required
                  />
                  <button className={styles.button} type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Connecting..." : "Log in to Shopify"}
                  </button>
                </div>
                {errors?.shop ? (
                  <span className={styles.errorText}>{errors.shop}</span>
                ) : (
                  <span className={styles.hintText}>

                  </span>
                )}
              </div>
            </Form>
          )}
        </div>

        <div className={styles.featuresGrid}>
          <div className={styles.featureCard}>
            <h2 className={styles.featureTitle}>Bulk Catalog Editing</h2>
            <p className={styles.featureDesc}>
              Update prices, compare-at prices, SKUs, tags, status, vendor, and metafields across
              your catalog or via CSV/JSONL import.
            </p>
          </div>
          <div className={styles.featureCard}>
            <h2 className={styles.featureTitle}>Flash Sales &amp; 1-Click Rollback</h2>
            <p className={styles.featureDesc}>
              Schedule future campaigns with automatic price revert, full before/after diffs, and
              instant 1-click undo.
            </p>
          </div>
          <div className={styles.featureCard}>
            <h2 className={styles.featureTitle}>Automated Rules</h2>
            <p className={styles.featureDesc}>
              Auto-tag low-stock or on-sale items on Shopify webhooks or recurring hourly, daily,
              and weekly schedules.
            </p>
          </div>
        </div>

        <div style={{ textAlign: "center", fontSize: "13px", color: "#6d7175" }}>
          <Link to="/privacy" style={{ color: "#6d7175", textDecoration: "underline" }}>
            Privacy Policy
          </Link>
        </div>
      </div>
    </div>
  );
}
