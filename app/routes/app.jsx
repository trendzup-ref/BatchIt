import { Outlet, useLoaderData, useLocation, useNavigation, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData();
  const navigation = useNavigation();
  const location = useLocation();

  const isSwitchingPages =
    navigation.state === "loading" &&
    Boolean(navigation.location) &&
    navigation.location.pathname !== location.pathname;

  return (
    <AppProvider apiKey={apiKey}>
      <style>{`
        @keyframes batchItPageSpin {
          to { transform: rotate(360deg); }
        }
      `}</style>
      <s-app-nav>
        <s-link href="/app/dashboard">Dashboard</s-link>
        <s-link href="/app">Product Catalog</s-link>
        <s-link href="/app/rules">Automated Rules</s-link>
        <s-link href="/app/history">Job History & Rollback</s-link>
        <s-link href="/app/pricing">Plans & Pricing</s-link>
      </s-app-nav>
      {isSwitchingPages ? (
        <div
          role="status"
          aria-live="polite"
          aria-label="Loading page"
          style={{
            position: "fixed",
            inset: 0,
            background: "#ffffff",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1300,
          }}
        >
          <div
            style={{
              width: "44px",
              height: "44px",
              borderRadius: "50%",
              border: "4px solid #e1e3e5",
              borderTopColor: "#008060",
              animation: "batchItPageSpin 0.8s linear infinite",
              marginBottom: "14px",
            }}
          />
          <span style={{ fontSize: "14px", fontWeight: "600", color: "#202223" }}>
            Loading...
          </span>
        </div>
      ) : (
        <Outlet />
      )}
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
