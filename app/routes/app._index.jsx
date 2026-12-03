import { useState, useEffect } from "react";
import {
  useLoaderData,
  useSearchParams,
  useNavigation,
  useRouteError,
  useFetcher,
  useRevalidator,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  getPaginatedProducts,
  getProductsCount,
} from "../services/products.server";
import { getStoreSubscription } from "../services/subscription.server";
import { compileFilterConditions } from "../services/filterBuilder";
import {
  DownloadIcon,
  SearchIcon,
  ChevronUpIcon,
  StarIcon,
  ClockIcon,
  DocumentIcon,
  CheckIcon,
  CloseIcon,
} from "../components/Icons";

const ACTION_LABELS = {
  TAGS: "Add / Remove Tags",
  STATUS: "Change Product Status",
  VENDOR: "Set Product Vendor",
  BASIC_PRICE: "Set Basic Price",
  PRICE: "Adjust Variant Prices",
  COMPARE_PRICE: "Set / Adjust Compare-at-Price",
  SKU: "Update Variant SKUs",
  METAFIELD: "Edit / Clear Metafield",
  TEXT_REPLACE: "Find & Replace (Title / Description)",
};

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const url = new URL(request.url);

  const after = url.searchParams.get("after");
  const before = url.searchParams.get("before");
  const textSearch = url.searchParams.get("search") || "";
  const rawFilterPreset = url.searchParams.get("preset") || "";

  try {
    const { subscription, plan } = await getStoreSubscription(session.shop);
    const filterPreset = plan.filteringMode === "MANUAL" ? "" : rawFilterPreset;

    // Combine typed search and filter preset for Shopify GraphQL query
    const combinedQuery = [filterPreset, textSearch].filter(Boolean).join(" ");

    const { products, pageInfo } = await getPaginatedProducts(admin, {
      limit: 20,
      after,
      before,
      query: combinedQuery || null,
    });

    const totalMatchingCount = await getProductsCount(admin, combinedQuery || null);

    let savedPresets = [];
    try {
      savedPresets = await prisma.savedFilterPreset.findMany({
        where: { shop: session.shop },
        orderBy: { createdAt: "desc" },
      });
    } catch {
      savedPresets = [];
    }

    let pendingScheduledJobIds = [];
    try {
      const scheduledJobs = await prisma.batchJob.findMany({
        where: {
          shop: session.shop,
          status: { in: ["SCHEDULED", "RUNNING"] },
          scheduledAt: { not: null },
        },
        select: { id: true },
        orderBy: { scheduledAt: "asc" },
        take: 10,
      });
      pendingScheduledJobIds = scheduledJobs.map((j) => j.id);
    } catch {
      pendingScheduledJobIds = [];
    }

    return {
      products,
      pageInfo,
      textSearch,
      filterPreset,
      totalMatchingCount,
      pendingScheduledJobIds,
      savedPresets: savedPresets.map((p) => ({
        id: p.id,
        name: p.name,
        conditions: p.conditions,
        query: p.query,
      })),
      subscription: {
        tier: subscription.tier,
        monthlyJobsCount: subscription.monthlyJobsCount,
      },
      plan: {
        name: plan.name,
        batchSizeLimit: plan.batchSizeLimit,
        monthlyJobsLimit: plan.monthlyJobsLimit,
        allowImportFile: !!plan.allowImportFile,
        allowScheduledJobs: !!plan.allowScheduledJobs,
        allowAdvancedMetafieldRules: !!plan.allowAdvancedMetafieldRules,
        filteringMode: plan.filteringMode || "MANUAL",
      },
      error: null,
    };
  } catch (err) {
    console.error("Failed to load products:", err);
    return {
      products: [],
      pageInfo: {
        hasNextPage: false,
        hasPreviousPage: false,
        startCursor: null,
        endCursor: null,
      },
      textSearch,
      filterPreset: "",
      subscription: { tier: "FREE", monthlyJobsCount: 0 },
      plan: {
        name: "Free",
        batchSizeLimit: 50,
        monthlyJobsLimit: 5,
        allowImportFile: false,
        filteringMode: "MANUAL",
      },
      error: err.message,
    };
  }
};

export default function ProductsPage() {
  const loaderData = useLoaderData();
  const products = loaderData?.products || [];
  const pageInfo = loaderData?.pageInfo || {
    hasNextPage: false,
    hasPreviousPage: false,
    startCursor: null,
    endCursor: null,
  };
  const textSearch = loaderData?.textSearch || "";
  const filterPreset = loaderData?.filterPreset || "";
  const totalMatchingCount = loaderData?.totalMatchingCount || products.length;
  const savedPresets = loaderData?.savedPresets || [];
  const subscription = loaderData?.subscription || { tier: "FREE" };
  const plan = loaderData?.plan || { name: "Free", filteringMode: "MANUAL" };
  const error = loaderData?.error || null;

  const [searchParams, setSearchParams] = useSearchParams();
  const navigation = useNavigation();
  const fetcher = useFetcher();
  const pollFetcher = useFetcher();
  const scheduledPollFetcher = useFetcher();
  const presetFetcher = useFetcher();
  const revalidator = useRevalidator();
  const isLoading =
    (navigation.state === "loading" && navigation.location?.pathname === "/app") ||
    fetcher.state !== "idle";

  const [trackedScheduledIds, setTrackedScheduledIds] = useState(
    () => loaderData?.pendingScheduledJobIds || []
  );
  const [scheduledNotice, setScheduledNotice] = useState(null);

  // Checkbox selection state
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectAllMatching, setSelectAllMatching] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Active bulk job tracking state
  const [activeJob, setActiveJob] = useState(null);
  const [animatedProgress, setAnimatedProgress] = useState(0);

  // Form states inside modal
  const [actionType, setActionType] = useState("TAGS"); // TAGS | STATUS | VENDOR | BASIC_PRICE | PRICE | ...
  const [tagsToAdd, setTagsToAdd] = useState("");
  const [tagsToRemove, setTagsToRemove] = useState("");
  const [targetStatus, setTargetStatus] = useState("ACTIVE");
  const [vendorValue, setVendorValue] = useState("");
  const [basicPriceValue, setBasicPriceValue] = useState("19.99");

  // Price adjustment states
  const [priceAdjType, setPriceAdjType] = useState("PERCENT"); // PERCENT | FIXED
  const [priceAdjValue, setPriceAdjValue] = useState("10");
  const [priceRounding, setPriceRounding] = useState("NONE"); // NONE | 0.99 | 0.00

  // Compare-at-Price states
  const [comparePriceMode, setComparePriceMode] = useState("COPY_PRICE"); // COPY_PRICE | PERCENT | FIXED | CLEAR
  const [comparePriceValue, setComparePriceValue] = useState("20");
  const [comparePriceRounding, setComparePriceRounding] = useState("NONE"); // NONE | 0.99 | 0.00

  // SKU editing states
  const [skuMode, setSkuMode] = useState("PREFIX"); // PREFIX | SUFFIX | REPLACE | SET | CLEAR
  const [skuValue, setSkuValue] = useState("");
  const [skuFindText, setSkuFindText] = useState("");
  const [skuReplaceText, setSkuReplaceText] = useState("");

  // Metafield editing states
  const [metafieldMode, setMetafieldMode] = useState("SET"); // SET | DELETE
  const [metafieldNamespace, setMetafieldNamespace] = useState("custom");
  const [metafieldKey, setMetafieldKey] = useState("");
  const [metafieldType, setMetafieldType] = useState("single_line_text_field");
  const [metafieldValue, setMetafieldValue] = useState("");

  // Find & Replace states
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [replaceScope, setReplaceScope] = useState("TITLE"); // TITLE | DESCRIPTION | BOTH

  // CSV/JSONL File Import states
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importFileType, setImportFileType] = useState("csv"); // csv | jsonl
  const [importFileText, setImportFileText] = useState("");
  const [importError, setImportError] = useState(null);

  // Pre-execution Preview state (step inside modal: "CONFIG" | "PREVIEW")
  const [modalStep, setModalStep] = useState("CONFIG");
  const [modalFormError, setModalFormError] = useState(null);

  const validateBulkActionInputs = () => {
    if (actionType === "TAGS") {
      const hasAdd = tagsToAdd.split(",").some((t) => t.trim().length > 0);
      const hasRemove = tagsToRemove.split(",").some((t) => t.trim().length > 0);
      if (!hasAdd && !hasRemove) {
        setModalFormError("Please enter at least one tag to add or remove.");
        return false;
      }
    } else if (actionType === "STATUS") {
      if (!targetStatus) {
        setModalFormError("Please select a product status.");
        return false;
      }
    } else if (actionType === "VENDOR") {
      if (!vendorValue.trim()) {
        setModalFormError("Vendor name is required.");
        return false;
      }
    } else if (actionType === "BASIC_PRICE") {
      const trimmed = String(basicPriceValue ?? "").trim();
      const num = Number(trimmed);
      if (!trimmed || isNaN(num) || num < 0) {
        setModalFormError("Please enter a valid price (0 or greater).");
        return false;
      }
    } else if (actionType === "PRICE") {
      const trimmed = String(priceAdjValue ?? "").trim();
      if (!trimmed || isNaN(Number(trimmed))) {
        setModalFormError("Please enter a valid price adjustment amount.");
        return false;
      }
    } else if (actionType === "COMPARE_PRICE") {
      if (comparePriceMode === "PERCENT" || comparePriceMode === "FIXED") {
        const trimmed = String(comparePriceValue ?? "").trim();
        const num = Number(trimmed);
        if (!trimmed || isNaN(num) || (comparePriceMode === "FIXED" && num < 0)) {
          setModalFormError("Please enter a valid compare-at price value.");
          return false;
        }
      }
    } else if (actionType === "SKU") {
      if (skuMode === "PREFIX" || skuMode === "SUFFIX" || skuMode === "SET") {
        if (!skuValue.trim()) {
          setModalFormError("Please enter a SKU value for this operation.");
          return false;
        }
      } else if (skuMode === "REPLACE") {
        if (!skuFindText) {
          setModalFormError("Please enter the SKU text to find.");
          return false;
        }
      }
    } else if (actionType === "METAFIELD") {
      if (!metafieldNamespace.trim()) {
        setModalFormError("Metafield namespace is required.");
        return false;
      }
      if (!metafieldKey.trim()) {
        setModalFormError("Metafield key is required.");
        return false;
      }
      if (metafieldMode !== "DELETE" && !metafieldValue.trim()) {
        setModalFormError("Metafield value is required.");
        return false;
      }
    } else if (actionType === "TEXT_REPLACE") {
      if (!findText) {
        setModalFormError("Please enter the text to find.");
        return false;
      }
    }

    setModalFormError(null);
    return true;
  };

  // Scheduled Jobs & Auto-Revert (Flash Sale) states
  const [isScheduledMode, setIsScheduledMode] = useState(false);
  const [scheduledDateTime, setScheduledDateTime] = useState("");
  const [isAutoRevertEnabled, setIsAutoRevertEnabled] = useState(false);
  const [autoRevertDateTime, setAutoRevertDateTime] = useState("");
  const [scheduleError, setScheduleError] = useState(null);

  const toLocalDateTimeInputValue = (date = new Date()) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  const validateScheduleInputs = () => {
    const now = new Date();
    let parsedSchedule = null;

    if (isScheduledMode) {
      if (!scheduledDateTime) {
        setScheduleError("Please select a future date & time for the scheduled bulk edit.");
        return false;
      }
      parsedSchedule = new Date(scheduledDateTime);
      if (isNaN(parsedSchedule.getTime()) || parsedSchedule <= now) {
        setScheduleError("Scheduled date & time must be in the future.");
        return false;
      }
    }

    if (isAutoRevertEnabled) {
      if (!autoRevertDateTime) {
        setScheduleError("Please select a future date & time for auto-revert.");
        return false;
      }
      const parsedRevert = new Date(autoRevertDateTime);
      if (isNaN(parsedRevert.getTime()) || parsedRevert <= now) {
        setScheduleError("Auto-revert date & time must be in the future.");
        return false;
      }
      if (parsedSchedule && parsedRevert <= parsedSchedule) {
        setScheduleError("Auto-revert date & time must be after the scheduled start time.");
        return false;
      }
    }

    setScheduleError(null);
    return true;
  };

  // Multi-condition filter builder & saved presets states
  const [showFilterBuilder, setShowFilterBuilder] = useState(false);
  const [filterConditions, setFilterConditions] = useState([
    { field: "status", operator: "EQUALS", value: "ACTIVE" },
  ]);
  const [presetName, setPresetName] = useState("");
  const [presetError, setPresetError] = useState(null);

  // When job triggers, initialize progress animation
  useEffect(() => {
    if (fetcher.state === "submitting" && selectedIds.length > 0) {
      setActiveJob({
        id: "pending",
        status: "RUNNING",
        totalItems: selectedIds.length,
        processedItems: 0,
      });
      setAnimatedProgress(5);
    }
  }, [fetcher.state, selectedIds.length]);

  // When fetcher completes submitting batch job
  useEffect(() => {
    if (fetcher.data?.error) {
      // Backend returned an error immediately
      setSelectedIds([]);
      setActiveJob({
        id: "failed",
        status: "FAILED",
        totalItems: 0,
        processedItems: 0,
        errorMessage: fetcher.data.error,
      });
    } else if (fetcher.data?.batchJob?.id) {
      setSelectedIds([]);
      if (fetcher.data.batchJob.status === "SCHEDULED") {
        // Scheduled jobs run later in the background — do not open the progress modal
        setActiveJob(null);
        setAnimatedProgress(0);
        setScheduledNotice(null);
        setTrackedScheduledIds((prev) =>
          prev.includes(fetcher.data.batchJob.id)
            ? prev
            : [...prev, fetcher.data.batchJob.id]
        );
      } else {
        // Synchronous job finished
        setActiveJob({
          id: fetcher.data.batchJob.id,
          status: fetcher.data.batchJob.status,
          totalItems: fetcher.data.batchJob.totalItems,
          processedItems: fetcher.data.batchJob.processedItems,
          errorMessage: fetcher.data.batchJob.errorMessage,
        });
        if (fetcher.data.batchJob.status === "COMPLETED") {
          setAnimatedProgress(100);
        }
      }
    } else if (fetcher.data?.batchJobId) {
      // Asynchronous bulk operation started
      setSelectedIds([]);
      setActiveJob({
        id: fetcher.data.batchJobId,
        status: "RUNNING",
        totalItems: fetcher.data.totalItems || 0,
        processedItems: 0,
      });
    }
  }, [fetcher.data]);

  // Poll pending scheduled jobs in the background so completion pops a banner in the UI
  useEffect(() => {
    if (trackedScheduledIds.length === 0) return;

    const interval = setInterval(() => {
      scheduledPollFetcher.load(`/api/jobs/${trackedScheduledIds[0]}`);
    }, 5000);

    return () => clearInterval(interval);
  }, [trackedScheduledIds, scheduledPollFetcher]);

  useEffect(() => {
    const data = scheduledPollFetcher.data;
    if (!data?.id) return;

    if (data.status === "COMPLETED" || data.status === "FAILED") {
      setTrackedScheduledIds((prev) => prev.filter((id) => id !== data.id));
      setScheduledNotice({
        id: data.id,
        name: data.name,
        status: data.status,
        processedItems: data.processedItems,
        totalItems: data.totalItems,
        errorMessage: data.errorMessage,
      });
      revalidator.revalidate();
    }
  }, [scheduledPollFetcher.data, revalidator]);

  // Smoothly increment animatedProgress while RUNNING
  const isJobRunning = activeJob?.status === "RUNNING";
  useEffect(() => {
    if (!isJobRunning) return;

    const timer = setInterval(() => {
      setAnimatedProgress((prev) => {
        // While running, organically creep up toward 90% until backend completes
        if (prev < 30) return prev + 3;
        if (prev < 60) return prev + 2;
        if (prev < 90) return prev + 1;
        return prev;
      });
    }, 400);

    return () => clearInterval(timer);
  }, [isJobRunning]);

  // Poll job status every 2.5s if a job is RUNNING
  useEffect(() => {
    if (!activeJob?.id || activeJob.id === "pending" || activeJob.status !== "RUNNING") return;

    const interval = setInterval(() => {
      pollFetcher.load(`/api/jobs/${activeJob.id}`);
    }, 2500);

    return () => clearInterval(interval);
  }, [activeJob?.id, activeJob?.status, pollFetcher]);

  // Update activeJob state from polling endpoint
  useEffect(() => {
    if (pollFetcher.data && !pollFetcher.data.error) {
      const data = pollFetcher.data;
      setActiveJob((prev) => ({
        ...prev,
        status: data.status,
        totalItems: data.totalItems,
        processedItems: data.processedItems,
        errorMessage: data.errorMessage,
      }));

      if (data.status === "COMPLETED") {
        setAnimatedProgress(100);
      } else if (data.progressPercent > 0) {
        setAnimatedProgress((prev) => Math.max(prev, data.progressPercent));
      }
    }
  }, [pollFetcher.data]);

  // Selection helpers
  const currentPageIds = products.map((p) => p.id);
  const selectedOnCurrentPageCount = products.filter((p) => selectedIds.includes(p.id)).length;
  const allCurrentPageSelected =
    products.length > 0 && selectedOnCurrentPageCount === products.length;
  const someCurrentPageSelected =
    selectedOnCurrentPageCount > 0 && selectedOnCurrentPageCount < products.length;

  // Toggle select-all for the products visible on the current page while preserving selections from other pages
  const toggleSelectAll = () => {
    if (selectAllMatching) {
      setSelectedIds([]);
      setSelectAllMatching(false);
      return;
    }

    if (allCurrentPageSelected) {
      // Uncheck current page items without wiping items selected from other pages
      setSelectedIds((prev) => prev.filter((id) => !currentPageIds.includes(id)));
    } else {
      // Add current page items to existing selections (union without duplicates)
      setSelectedIds((prev) => Array.from(new Set([...prev, ...currentPageIds])));
    }
  };

  const toggleSelectOne = (id) => {
    setSelectAllMatching(false);
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter((item) => item !== id));
    } else {
      setSelectedIds([...selectedIds, id]);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const query = form.elements.namedItem("search")?.value?.trim() || "";
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("after");
    nextParams.delete("before");
    if (query) {
      nextParams.set("search", query);
    } else {
      nextParams.delete("search");
    }
    setSearchParams(nextParams);
    setSelectedIds([]);
  };

  const handleApplyPreset = (presetQuery) => {
    if (presetQuery && plan.filteringMode === "MANUAL") {
      setPresetError("Quick Filters & Saved Presets require the Growth (Pro) or Scale (Plus) plan.");
      return;
    }
    setPresetError(null);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("after");
    nextParams.delete("before");
    if (presetQuery) {
      nextParams.set("preset", presetQuery);
    } else {
      nextParams.delete("preset");
    }
    setSearchParams(nextParams);
    setSelectedIds([]);
  };

  const handleNextPage = () => {
    if (!pageInfo.hasNextPage || !pageInfo.endCursor) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("before");
    nextParams.set("after", pageInfo.endCursor);
    setSearchParams(nextParams);
    // Preserves selectedIds across pages!
  };

  const handlePrevPage = () => {
    if (!pageInfo.hasPreviousPage || !pageInfo.startCursor) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("after");
    nextParams.set("before", pageInfo.startCursor);
    setSearchParams(nextParams);
    // Preserves selectedIds across pages!
  };

  // Dispatch Batch Edit to /api/batch
  const handleApplyBatch = () => {
    const changes = {};

    if (actionType === "TAGS") {
      const addList = tagsToAdd
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const removeList = tagsToRemove
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      if (addList.length > 0) changes.tagsToAdd = addList;
      if (removeList.length > 0) changes.tagsToRemove = removeList;
    } else if (actionType === "STATUS") {
      changes.status = targetStatus;
    } else if (actionType === "VENDOR") {
      changes.vendor = vendorValue.trim();
    } else if (actionType === "BASIC_PRICE") {
      changes.priceAdjustment = {
        type: "FIXED_SET",
        value: parseFloat(basicPriceValue || "0"),
        roundTo: null,
      };
      changes.basicPrice = true;
    } else if (actionType === "PRICE") {
      changes.priceAdjustment = {
        type: priceAdjType,
        value: parseFloat(priceAdjValue || "0"),
        roundTo: priceRounding === "NONE" ? null : priceRounding,
      };
      // For plan gatekeeper verification
      changes.variantPrices = true;
    } else if (actionType === "COMPARE_PRICE") {
      changes.compareAtPriceAdjustment = {
        mode: comparePriceMode,
        value: parseFloat(comparePriceValue || "0"),
        roundTo: comparePriceRounding === "NONE" ? null : comparePriceRounding,
      };
      changes.compareAtPrice = true;
    } else if (actionType === "SKU") {
      changes.skuAdjustment = {
        mode: skuMode,
        value: skuValue,
        findText: skuFindText,
        replaceText: skuReplaceText,
      };
      changes.skus = true;
    } else if (actionType === "METAFIELD") {
      changes.metafieldUpdate = {
        mode: metafieldMode,
        namespace: metafieldNamespace,
        key: metafieldKey,
        type: metafieldType,
        value: metafieldValue,
      };
      changes.metafields = true;
    } else if (actionType === "TEXT_REPLACE") {
      changes.textReplace = {
        findText,
        replaceText,
        targetField: replaceScope,
      };
    }

    const resolvedJobType =
      actionType === "TAGS"
        ? "TAG_UPDATE"
        : actionType === "STATUS"
          ? "STATUS_UPDATE"
          : actionType === "PRICE" || actionType === "COMPARE_PRICE" || actionType === "BASIC_PRICE"
            ? "PRICE_UPDATE"
            : actionType === "METAFIELD"
              ? "METAFIELD_UPDATE"
              : actionType === "TEXT_REPLACE"
                ? "TEXT_REPLACE"
                : "CUSTOM";

    if (!validateBulkActionInputs() || !validateScheduleInputs()) {
      setModalStep("CONFIG");
      return;
    }

    const effectiveItemCount = selectAllMatching ? totalMatchingCount : selectedIds.length;
    const actionLabel = ACTION_LABELS[actionType] || actionType;
    const autoRevertIso =
      isAutoRevertEnabled && autoRevertDateTime ? new Date(autoRevertDateTime).toISOString() : null;

    // If scheduled for the future, don't show animated progress bar
    if (isScheduledMode && scheduledDateTime) {
      const scheduledIso = new Date(scheduledDateTime).toISOString();
      fetcher.submit(
        JSON.stringify({
          name: actionLabel,
          jobType: resolvedJobType,
          productIds: selectedIds,
          selectAllMatching,
          filterQuery: [filterPreset, textSearch].filter(Boolean).join(" "),
          changes,
          scheduledAt: scheduledIso,
          autoRevertAt: autoRevertIso,
        }),
        {
          method: "POST",
          action: "/api/batch",
          encType: "application/json",
        }
      );

      setSelectedIds([]);
      setSelectAllMatching(false);
      setIsModalOpen(false);
      setIsScheduledMode(false);
      setScheduleError(null);
      return;
    }

    // Open progress modal immediately at 8%
    setActiveJob({
      id: "pending",
      status: "RUNNING",
      totalItems: effectiveItemCount,
      processedItems: 0,
    });
    setAnimatedProgress(8);

    fetcher.submit(
      JSON.stringify({
        name: actionLabel,
        jobType: resolvedJobType,
        productIds: selectedIds,
        selectAllMatching,
        filterQuery: [filterPreset, textSearch].filter(Boolean).join(" "),
        changes,
        autoRevertAt: autoRevertIso,
      }),
      {
        method: "POST",
        action: "/api/batch",
        encType: "application/json",
      }
    );

    // Deselect immediately when operation starts
    setSelectedIds([]);
    setSelectAllMatching(false);
    setIsModalOpen(false);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportFile(file);
    const isJsonl = file.name.endsWith(".jsonl") || file.name.endsWith(".json");
    setImportFileType(isJsonl ? "jsonl" : "csv");

    const reader = new FileReader();
    reader.onload = (event) => {
      setImportFileText(event.target?.result || "");
      setImportError(null);
    };
    reader.readAsText(file);
  };

  const handleSubmitImport = () => {
    if (!importFileText.trim()) {
      setImportError("Please select a file to import.");
      return;
    }

    if (!plan.allowImportFile) {
      setImportError(
        "Importing CSV or JSONL files requires the Growth (Pro) plan or higher. Please upgrade your subscription."
      );
      return;
    }

    // Open animated progress modal immediately
    setActiveJob({
      id: "pending",
      status: "RUNNING",
      totalItems: 1,
      processedItems: 0,
    });
    setAnimatedProgress(10);

    fetcher.submit(
      JSON.stringify({
        fileName: importFile?.name || "import-file",
        fileType: importFileType,
        fileContent: importFileText,
      }),
      {
        method: "POST",
        action: "/api/batch/import",
        encType: "application/json",
      }
    );

    setIsImportModalOpen(false);
  };

  /**
   * Generates and downloads a pre-formatted CSV template.
   * If products are currently loaded or selected, it pre-populates with actual store product IDs!
   * Otherwise, provides clean sample rows.
   */
  const handleDownloadCsvTemplate = (includeCurrentProducts = true) => {
    const headers = ["id", "title", "status", "tags", "vendor", "price", "compare_at_price"];
    let csvRows = [headers.join(",")];

    const sourceProducts =
      includeCurrentProducts && products.length > 0
        ? (selectedIds.length > 0
          ? products.filter((p) => selectedIds.includes(p.id))
          : products.slice(0, 10))
        : [];

    if (sourceProducts.length > 0) {
      for (const p of sourceProducts) {
        const firstVariant = p.variants?.edges?.[0]?.node;
        const currentPrice = firstVariant?.price || "";
        const comparePrice = firstVariant?.compareAtPrice || "";
        const tagsStr = (p.tags || []).join(", ");

        const row = [
          `"${p.id}"`,
          `"${(p.title || "").replace(/"/g, '""')}"`,
          `"${p.status || "ACTIVE"}"`,
          `"${tagsStr.replace(/"/g, '""')}"`,
          `"${(p.vendor || "").replace(/"/g, '""')}"`,
          `"${currentPrice}"`,
          `"${comparePrice}"`,
        ];
        csvRows.push(row.join(","));
      }
    } else {
      // Sample template rows
      csvRows.push(
        `"gid://shopify/Product/1234567890","Sample Classic T-Shirt","ACTIVE","summer, clothing, sale","MyBrand","29.99","39.99"`
      );
      csvRows.push(
        `"gid://shopify/Product/1234567891","Sample Running Shoes","DRAFT","footwear, sports","MyBrand","79.99","99.99"`
      );
    }

    const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      sourceProducts.length > 0 ? "batchit-store-products-template.csv" : "batchit-sample-template.csv"
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <s-page heading="Products Overview">
      {/* CSS Keyframes for Spin Animation */}
      <style>{`
        @keyframes batchItSpin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      `}</style>

      {/* Search and Filters Header */}
      <s-section>
        <div style={{ display: "flex", alignItems: "center", marginBottom: "10px" }}>
          <form onSubmit={handleSearch} style={{ display: "flex", gap: "10px", alignItems: "center", flexGrow: 1, maxWidth: "650px" }}>
            <input
              type="text"
              name="search"
              defaultValue={textSearch}
              key={textSearch}
              placeholder="Search by title, tag, vendor..."
              style={{
                padding: "8px 12px",
                borderRadius: "6px",
                border: "1px solid #c9cccf",
                flexGrow: 1,
                fontSize: "14px",
              }}
            />
            <s-button type="submit" variant="primary">
              Search
            </s-button>
            {(textSearch || filterPreset) && (
              <s-button
                type="button"
                variant="tertiary"
                onClick={() => {
                  setSearchParams(new URLSearchParams());
                  setSelectedIds([]);
                }}
              >
                Clear All
              </s-button>
            )}
          </form>

          {/* Current Tier Badge & Import File Action */}
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginLeft: "12px" }}>
            <s-button
              type="button"
              variant="secondary"
              onClick={() => {
                setImportError(null);
                setImportFile(null);
                setImportFileText("");
                setIsImportModalOpen(true);
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <DownloadIcon size={15} /> Import CSV/JSONL
              </span>
            </s-button>
          </div>
        </div>

        {/* Fast Filter Chips & Presets Bar */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", marginTop: "12px" }}>
          <span style={{ fontSize: "12px", fontWeight: "600", color: "#6d7175", marginRight: "4px" }}>
            Quick Filters:
          </span>
          {[
            { label: "All Products", query: "" },
            { label: "Active", query: "status:active" },
            { label: "Drafts", query: "status:draft" },
            { label: "Archived", query: "status:archived" },
            { label: "Out of Stock", query: "inventory_total:<=0" },
            { label: "In Stock", query: "inventory_total:>0" },
            { label: "No Vendor", query: "vendor:''" },
          ].map((preset) => {
            const isActive = (filterPreset || "") === preset.query;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleApplyPreset(preset.query)}
                style={{
                  background: isActive ? "#202223" : "#f1f2f3",
                  color: isActive ? "#ffffff" : "#202223",
                  border: isActive ? "1px solid #202223" : "1px solid #e1e3e5",
                  borderRadius: "16px",
                  padding: "5px 12px",
                  fontSize: "12px",
                  fontWeight: isActive ? "600" : "500",
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                {preset.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setShowFilterBuilder((prev) => !prev)}
            style={{
              background: showFilterBuilder ? "#eef2ff" : "#ffffff",
              color: showFilterBuilder ? "#4f46e5" : "#005bd3",
              border: "1px solid #b4dbff",
              borderRadius: "16px",
              padding: "5px 12px",
              fontSize: "12px",
              fontWeight: "600",
              cursor: "pointer",
              marginLeft: "4px",
            }}
          >
            {showFilterBuilder ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <ChevronUpIcon size={13} /> Hide Filters
              </span>
            ) : (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <SearchIcon size={13} /> Filter Rules
              </span>
            )}
            {plan.filteringMode !== "COMPLEX_MULTI_CONDITION" ? " (Plus)" : ""}
          </button>
        </div>

        {!showFilterBuilder && presetError && (
          <div style={{ marginTop: "8px", fontSize: "12px", color: "#996b00", display: "flex", alignItems: "center", gap: "5px" }}>
            <StarIcon size={13} /> <span>{presetError}</span>
          </div>
        )}

        {/* Saved Presets Bar */}
        {savedPresets.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", marginTop: "10px" }}>
            <span style={{ fontSize: "12px", fontWeight: "600", color: "#6d7175", marginRight: "4px" }}>
              Saved Presets:
            </span>
            {savedPresets.map((sp) => {
              const isActive = (filterPreset || "") === sp.query;
              return (
                <div
                  key={sp.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    background: isActive ? "#005bd3" : "#f0f7ff",
                    color: isActive ? "#ffffff" : "#005bd3",
                    border: "1px solid #b4dbff",
                    borderRadius: "16px",
                    overflow: "hidden",
                    fontSize: "12px",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (Array.isArray(sp.conditions) && sp.conditions.length > 0) {
                        setFilterConditions(sp.conditions);
                      }
                      handleApplyPreset(sp.query);
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "inherit",
                      padding: "4px 8px 4px 12px",
                      fontSize: "12px",
                      fontWeight: "600",
                      cursor: "pointer",
                    }}
                  >
                    {sp.name}
                  </button>
                  <button
                    type="button"
                    title="Delete preset"
                    onClick={() => {
                      presetFetcher.submit(JSON.stringify({ id: sp.id }), {
                        method: "DELETE",
                        action: "/api/presets",
                        encType: "application/json",
                      });
                    }}
                    style={{
                      background: "none",
                      border: "none",
                      color: "inherit",
                      padding: "4px 8px 4px 4px",
                      fontSize: "12px",
                      cursor: "pointer",
                      opacity: 0.75,
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Collapsible Multi-Condition Filter Builder */}
        {showFilterBuilder && (
          <div
            style={{
              marginTop: "14px",
              padding: "16px",
              background: "#fafbfb",
              border: "1px solid #dfe3e8",
              borderRadius: "10px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <span style={{ fontSize: "13px", fontWeight: "600", color: "#202223" }}>
                Filter Rules (Match All)
              </span>
              <button
                type="button"
                disabled={plan.filteringMode !== "COMPLEX_MULTI_CONDITION"}
                onClick={() =>
                  setFilterConditions((prev) => [
                    ...prev,
                    { field: "tag", operator: "EQUALS", value: "" },
                  ])
                }
                style={{
                  background: "#ffffff",
                  border: "1px solid #c9cccf",
                  borderRadius: "6px",
                  padding: "4px 10px",
                  fontSize: "12px",
                  fontWeight: "600",
                  color: plan.filteringMode !== "COMPLEX_MULTI_CONDITION" ? "#8c9196" : "#005bd3",
                  cursor: plan.filteringMode !== "COMPLEX_MULTI_CONDITION" ? "not-allowed" : "pointer",
                }}
              >
                + Add Rule
              </button>
            </div>

            {plan.filteringMode !== "COMPLEX_MULTI_CONDITION" && (
              <div
                style={{
                  background: "#eef2ff",
                  border: "1px solid #c7d2fe",
                  borderRadius: "6px",
                  padding: "10px 12px",
                  fontSize: "12px",
                  color: "#3730a3",
                  marginBottom: "12px",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <StarIcon size={13} />
                <span><strong>Scale (Plus) Feature:</strong> Combining multiple filter rules requires the Scale (Plus) plan ($49.99/mo).</span>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "12px" }}>
              {filterConditions.map((cond, idx) => {
                const isInventory = cond.field === "inventory_total";
                const isTitle = cond.field === "title";
                const isStatus = cond.field === "status";

                return (
                  <div
                    key={idx}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "150px 150px 1fr auto",
                      gap: "8px",
                      alignItems: "center",
                    }}
                  >
                    <select
                      value={cond.field}
                      onChange={(e) => {
                        const nextField = e.target.value;
                        const defaultOp =
                          nextField === "inventory_total"
                            ? "GT"
                            : nextField === "title"
                              ? "CONTAINS"
                              : "EQUALS";
                        const defaultVal = nextField === "status" ? "ACTIVE" : "";
                        setFilterConditions((prev) =>
                          prev.map((c, i) =>
                            i === idx ? { field: nextField, operator: defaultOp, value: defaultVal } : c
                          )
                        );
                      }}
                      style={{
                        padding: "6px 8px",
                        borderRadius: "6px",
                        border: "1px solid #c9cccf",
                        fontSize: "13px",
                      }}
                    >
                      <option value="status">Status</option>
                      <option value="tag">Tag</option>
                      <option value="vendor">Vendor</option>
                      <option value="product_type">Product Type</option>
                      <option value="title">Title</option>
                      <option value="sku">SKU</option>
                      <option value="inventory_total">Total Inventory</option>
                    </select>

                    <select
                      value={cond.operator}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFilterConditions((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, operator: val } : c))
                        );
                      }}
                      style={{
                        padding: "6px 8px",
                        borderRadius: "6px",
                        border: "1px solid #c9cccf",
                        fontSize: "13px",
                      }}
                    >
                      {isInventory ? (
                        <>
                          <option value="GT">Greater than (&gt;)</option>
                          <option value="GTE">At least (&gt;=)</option>
                          <option value="LT">Less than (&lt;)</option>
                          <option value="LTE">At most (&lt;=)</option>
                          <option value="EQUALS">Equals (=)</option>
                        </>
                      ) : isTitle ? (
                        <>
                          <option value="CONTAINS">Contains</option>
                          <option value="EQUALS">Exact Match</option>
                        </>
                      ) : (
                        <>
                          <option value="EQUALS">Is / Includes</option>
                          <option value="NOT_EQUALS">Is Not / Excludes</option>
                        </>
                      )}
                    </select>

                    {isStatus ? (
                      <select
                        value={cond.value}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFilterConditions((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, value: val } : c))
                          );
                        }}
                        style={{
                          padding: "6px 8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "13px",
                        }}
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="DRAFT">DRAFT</option>
                        <option value="ARCHIVED">ARCHIVED</option>
                      </select>
                    ) : (
                      <input
                        type={isInventory ? "number" : "text"}
                        value={cond.value}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFilterConditions((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, value: val } : c))
                          );
                        }}
                        placeholder={
                          isInventory
                            ? "e.g. 10"
                            : cond.field === "tag"
                              ? "e.g. summer"
                              : "Enter value..."
                        }
                        style={{
                          padding: "6px 8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "13px",
                        }}
                      />
                    )}

                    <button
                      type="button"
                      disabled={filterConditions.length <= 1}
                      onClick={() =>
                        setFilterConditions((prev) => prev.filter((_, i) => i !== idx))
                      }
                      style={{
                        background: "none",
                        border: "1px solid #e1e3e5",
                        borderRadius: "6px",
                        padding: "5px 9px",
                        fontSize: "12px",
                        color: filterConditions.length <= 1 ? "#c9cccf" : "#bf0711",
                        cursor: filterConditions.length <= 1 ? "not-allowed" : "pointer",
                      }}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Query Preview & Actions */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
                paddingTop: "10px",
                borderTop: "1px solid #e1e3e5",
              }}
            >
              <div style={{ fontSize: "12px", color: "#6d7175" }}>
                Query: <code>{compileFilterConditions(filterConditions) || "(empty)"}</code>
              </div>

              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => {
                    setPresetName(e.target.value);
                    setPresetError(null);
                  }}
                  placeholder="Preset name (e.g. Summer Low Stock)"
                  style={{
                    padding: "6px 10px",
                    borderRadius: "6px",
                    border: "1px solid #c9cccf",
                    fontSize: "12px",
                    width: "210px",
                  }}
                />
                <s-button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    if (plan.filteringMode === "MANUAL") {
                      setPresetError("Saved filter presets require the Growth (Pro) or Scale (Plus) plan.");
                      return;
                    }
                    const compiled = compileFilterConditions(filterConditions);
                    if (!presetName.trim() || !compiled) {
                      setPresetError("Enter a preset name and at least one valid condition.");
                      return;
                    }
                    setPresetError(null);
                    presetFetcher.submit(
                      JSON.stringify({
                        name: presetName.trim(),
                        conditions: filterConditions,
                        query: compiled,
                      }),
                      {
                        method: "POST",
                        action: "/api/presets",
                        encType: "application/json",
                      }
                    );
                    setPresetName("");
                  }}
                >
                  Save Preset
                </s-button>
                <s-button
                  type="button"
                  variant="primary"
                  {...(plan.filteringMode !== "COMPLEX_MULTI_CONDITION" ? { disabled: true } : {})}
                  onClick={() => {
                    const compiled = compileFilterConditions(filterConditions);
                    handleApplyPreset(compiled);
                  }}
                >
                  Apply Filters
                </s-button>
              </div>
            </div>

            {(presetError || presetFetcher.data?.error) && (
              <div style={{ marginTop: "8px", fontSize: "12px", color: "#bf0711" }}>
                {presetError || presetFetcher.data?.error}
              </div>
            )}
          </div>
        )}
      </s-section>

      {/* Fetcher error / scheduled confirmation notifications */}
      {fetcher.data?.error && (
        <s-banner tone="critical" heading="Bulk Operation Failed">
          <s-paragraph>{fetcher.data.error}</s-paragraph>
        </s-banner>
      )}
      {fetcher.data?.batchJob?.status === "SCHEDULED" &&
        fetcher.data.batchJob.id !== scheduledNotice?.id && (
          <s-banner tone="success" heading={`${fetcher.data.batchJob.name || "Job"} — Scheduled`}>
            <s-paragraph>
              {fetcher.data.batchJob.scheduledAt
                ? `Scheduled on ${new Date(fetcher.data.batchJob.scheduledAt).toLocaleString()}.`
                : fetcher.data.message || "Scheduled to run automatically at the selected time."}
            </s-paragraph>
          </s-banner>
        )}
      {scheduledNotice?.status === "COMPLETED" && (
        <s-banner tone="success" heading={`${scheduledNotice.name} — Completed`}>
          <s-paragraph>
            Finished updating {scheduledNotice.processedItems} / {scheduledNotice.totalItems} items.
          </s-paragraph>
        </s-banner>
      )}
      {scheduledNotice?.status === "FAILED" && (
        <s-banner tone="critical" heading={`${scheduledNotice.name} — Failed`}>
          <s-paragraph>
            {scheduledNotice.errorMessage || "An error occurred while running the scheduled job."}
          </s-paragraph>
        </s-banner>
      )}

      {/* Error Banner */}
      {error && (
        <s-banner tone="critical" heading="Could not load products">
          <s-paragraph>{error}</s-paragraph>
        </s-banner>
      )}

      {/* Products Table Area */}
      <s-section heading={isLoading ? "(Updating...)" : ` (${products.length} items shown)`}>
        {/* Sticky Top Selection Action Bar (avoids bottom-anchored Shopify Sidekick UI) */}
        {selectedIds.length > 0 && (
          <div
            style={{
              position: "sticky",
              top: "12px",
              background: "#202223",
              color: "#ffffff",
              padding: "10px 18px",
              borderRadius: "10px",
              boxShadow: "0 4px 14px rgba(0,0,0,0.18)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "16px",
              marginBottom: "14px",
              zIndex: 50,
            }}
          >
            <span style={{ fontWeight: "600", fontSize: "14px" }}>
              {selectAllMatching
                ? `All ${totalMatchingCount} store products selected`
                : `${selectedIds.length} product${selectedIds.length > 1 ? "s" : ""} selected`}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <s-button
                variant="secondary"
                onClick={() => {
                  setModalFormError(null);
                  setScheduleError(null);
                  setModalStep("CONFIG");
                  setIsModalOpen(true);
                }}
              >
                Bulk Actions
              </s-button>
              <s-button
                variant="secondary"
                onClick={() => {
                  setSelectedIds([]);
                  setSelectAllMatching(false);
                }}
              >
                Deselect
              </s-button>
            </div>
          </div>
        )}

        {isLoading ? (
          <div
            style={{
              padding: "60px 20px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              background: "#fafbfb",
              border: "1px dashed #d2d5d8",
              borderRadius: "10px",
              minHeight: "260px",
            }}
          >
            <div
              style={{
                width: "44px",
                height: "44px",
                borderRadius: "50%",
                border: "4px solid #e1e3e5",
                borderTopColor: "#008060",
                animation: "batchItSpin 0.85s linear infinite",
                marginBottom: "16px",
              }}
            />
            <span style={{ fontSize: "15px", fontWeight: "600", color: "#202223" }}>
              Loading Products...
            </span>
            <span style={{ fontSize: "13px", color: "#6d7175", marginTop: "4px" }}>
              Fetching latest catalog data from Shopify
            </span>
          </div>
        ) : products.length === 0 ? (
          <s-box padding="loose" background="subdued" borderRadius="base">
            <s-paragraph>
              No products found{(textSearch || filterPreset) ? ` matching current filters` : ""}.
            </s-paragraph>
          </s-box>
        ) : (
          <div>
            {/* Secondary Select All Storewide Banner */}
            {allCurrentPageSelected && totalMatchingCount > products.length && (
              <div
                style={{
                  background: "#f0f7ff",
                  border: "1px solid #b4dbff",
                  borderRadius: "8px",
                  padding: "10px 16px",
                  marginBottom: "12px",
                  fontSize: "13px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span>
                  {selectAllMatching
                    ? `All ${totalMatchingCount} products in this store/filter are selected.`
                    : `All ${products.length} products on this page are selected.`}
                </span>
                {!selectAllMatching ? (
                  <button
                    type="button"
                    onClick={() => setSelectAllMatching(true)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#005bd3",
                      fontWeight: "600",
                      cursor: "pointer",
                      textDecoration: "underline",
                      padding: 0,
                      fontSize: "13px",
                    }}
                  >
                    Select all {totalMatchingCount} products across entire store
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSelectAllMatching(false)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#6d7175",
                      cursor: "pointer",
                      textDecoration: "underline",
                      padding: 0,
                      fontSize: "13px",
                    }}
                  >
                    Clear storewide selection (keep page only)
                  </button>
                )}
              </div>
            )}

            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  textAlign: "left",
                  fontSize: "14px",
                }}
              >
                <thead>
                  <tr style={{ borderBottom: "2px solid #e1e3e5", background: "#f6f6f7" }}>
                    <th style={{ padding: "10px", width: "40px", textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={allCurrentPageSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someCurrentPageSelected;
                        }}
                        onChange={toggleSelectAll}
                        style={{ cursor: "pointer", width: "16px", height: "16px" }}
                      />
                    </th>
                    <th style={{ padding: "10px" }}>Product</th>
                    <th style={{ padding: "10px" }}>Title</th>
                    <th style={{ padding: "10px" }}>Status</th>
                    <th style={{ padding: "10px" }}>Inventory</th>
                    <th style={{ padding: "10px" }}>Price Range</th>
                    <th style={{ padding: "10px" }}>Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((product) => {
                    const isChecked = selectedIds.includes(product.id);
                    const variants = product.variants?.nodes || [];
                    const prices = variants.map((v) => parseFloat(v.price || "0")).filter(Boolean);
                    const minPrice = prices.length > 0 ? Math.min(...prices).toFixed(2) : "0.00";
                    const maxPrice = prices.length > 0 ? Math.max(...prices).toFixed(2) : "0.00";
                    const priceDisplay =
                      minPrice === maxPrice ? `$${minPrice}` : `$${minPrice} - $${maxPrice}`;

                    const imageUrl = product.featuredImage?.url;

                    return (
                      <tr
                        key={product.id}
                        style={{
                          borderBottom: "1px solid #e1e3e5",
                          verticalAlign: "middle",
                          background: isChecked ? "#f0f7ff" : "transparent",
                        }}
                      >
                        <td style={{ padding: "10px", textAlign: "center" }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectOne(product.id)}
                            style={{ cursor: "pointer", width: "16px", height: "16px" }}
                          />
                        </td>
                        <td style={{ padding: "10px", width: "50px" }}>
                          {imageUrl ? (
                            <img
                              src={imageUrl}
                              alt={product.featuredImage?.altText || product.title}
                              style={{
                                width: "40px",
                                height: "40px",
                                objectFit: "cover",
                                borderRadius: "4px",
                                border: "1px solid #e1e3e5",
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                width: "40px",
                                height: "40px",
                                background: "#e4e5e7",
                                borderRadius: "4px",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: "10px",
                                color: "#8c9196",
                              }}
                            >
                              No Img
                            </div>
                          )}
                        </td>
                        <td style={{ padding: "10px", fontWeight: "600" }}>
                          {product.title}
                          <div style={{ fontSize: "12px", color: "#6d7175", fontWeight: "400" }}>
                            {product.vendor || "No vendor"} • {variants.length} variant(s)
                          </div>
                        </td>
                        <td style={{ padding: "10px" }}>
                          <span
                            style={{
                              padding: "3px 8px",
                              borderRadius: "12px",
                              fontSize: "12px",
                              fontWeight: "bold",
                              color:
                                product.status === "ACTIVE"
                                  ? "#108043"
                                  : product.status === "DRAFT"
                                    ? "#996b00"
                                    : "#5c5f62",
                            }}
                          >
                            {product.status}
                          </span>
                        </td>
                        <td style={{ padding: "10px" }}>
                          {product.totalInventory ?? "0"} in stock
                        </td>
                        <td style={{ padding: "10px" }}>{priceDisplay}</td>
                        <td style={{ padding: "10px", maxWidth: "220px" }}>
                          {product.tags && product.tags.length > 0 ? (
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                              {product.tags.slice(0, 4).map((tag, idx) => (
                                <span
                                  key={idx}
                                  style={{
                                    background: "#f1f2f3",
                                    padding: "2px 6px",
                                    borderRadius: "4px",
                                    fontSize: "11px",
                                    color: "#303030",
                                  }}
                                >
                                  {tag}
                                </span>
                              ))}
                              {product.tags.length > 4 && (
                                <span style={{ fontSize: "11px", color: "#6d7175" }}>
                                  +{product.tags.length - 4} more
                                </span>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: "#8c9196", fontSize: "12px" }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Pagination Controls */}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: "10px",
            marginTop: "16px",
            alignItems: "center",
          }}
        >
          <s-button
            onClick={handlePrevPage}
            {...(!pageInfo.hasPreviousPage ? { disabled: true } : {})}
          >
            Previous
          </s-button>
          <s-button
            onClick={handleNextPage}
            {...(!pageInfo.hasNextPage ? { disabled: true } : {})}
          >
            Next
          </s-button>
        </div>
      </s-section>

      {/* Bulk Action Modal */}
      {isModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0, 0, 0, 0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              background: "#ffffff",
              padding: "24px",
              borderRadius: "10px",
              width: modalStep === "PREVIEW" ? "560px" : "480px",
              maxWidth: "92%",
              boxShadow: "0 10px 25px rgba(0,0,0,0.15)",
              transition: "width 0.2s ease",
            }}
          >
            {/* Modal Step 1: CONFIGURATION */}
            {modalStep === "CONFIG" ? (
              <>
                <h3 style={{ margin: "0 0 16px 0", fontSize: "18px" }}>
                  Bulk Edit ({selectAllMatching ? `${totalMatchingCount} Storewide` : selectedIds.length} Products)
                </h3>

                {/* Action Type Selector */}
                <div style={{ marginBottom: "16px" }}>
                  <label htmlFor="action-type-select" style={{ display: "block", marginBottom: "6px", fontWeight: "600", fontSize: "13px" }}>
                    Select Action:
                  </label>
                  <select
                    id="action-type-select"
                    value={actionType}
                    onChange={(e) => {
                      setActionType(e.target.value);
                      setModalFormError(null);
                    }}
                    style={{
                      width: "100%",
                      padding: "8px",
                      borderRadius: "6px",
                      border: "1px solid #c9cccf",
                      fontSize: "14px",
                    }}
                  >
                    <option value="TAGS">Add / Remove Tags</option>
                    <option value="STATUS">Change Product Status</option>
                    <option value="VENDOR">Set Product Vendor</option>
                    <option value="BASIC_PRICE">Set Basic Price (Fixed $)</option>
                    <option value="PRICE">Adjust Variant Prices (Pro)</option>
                    <option value="COMPARE_PRICE">Set / Adjust Compare-at-Price (Pro)</option>
                    <option value="SKU">Update Variant SKUs (Pro)</option>
                    <option value="METAFIELD">Edit / Clear Metafield (Pro)</option>
                    <option value="TEXT_REPLACE">Find &amp; Replace (Title / Description)</option>
                  </select>
                </div>

                {/* Tags Inputs */}
                {actionType === "TAGS" && (
                  <div>
                    <div style={{ marginBottom: "12px" }}>
                      <label htmlFor="tags-to-add-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Tags to Add (comma-separated):
                      </label>
                      <input
                        id="tags-to-add-input"
                        type="text"
                        value={tagsToAdd}
                        onChange={(e) => setTagsToAdd(e.target.value)}
                        placeholder="e.g. summer-sale, featured"
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      />
                    </div>
                    <div style={{ marginBottom: "16px" }}>
                      <label htmlFor="tags-to-remove-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Tags to Remove (comma-separated):
                      </label>
                      <input
                        id="tags-to-remove-input"
                        type="text"
                        value={tagsToRemove}
                        onChange={(e) => setTagsToRemove(e.target.value)}
                        placeholder="e.g. old-season, discount"
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Status Selector */}
                {actionType === "STATUS" && (
                  <div style={{ marginBottom: "16px" }}>
                    <label htmlFor="status-select" style={{ display: "block", marginBottom: "6px", fontSize: "13px" }}>
                      New Status:
                    </label>
                    <select
                      id="status-select"
                      value={targetStatus}
                      onChange={(e) => setTargetStatus(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "8px",
                        borderRadius: "6px",
                        border: "1px solid #c9cccf",
                        fontSize: "14px",
                      }}
                    >
                      <option value="ACTIVE">ACTIVE (Published)</option>
                      <option value="DRAFT">DRAFT (Hidden)</option>
                      {subscription.tier !== "FREE" && <option value="ARCHIVED">ARCHIVED</option>}
                    </select>
                  </div>
                )}

                {/* Vendor Input */}
                {actionType === "VENDOR" && (
                  <div style={{ marginBottom: "16px" }}>
                    <label htmlFor="vendor-value-input" style={{ display: "block", marginBottom: "6px", fontSize: "13px" }}>
                      New Product Vendor:
                    </label>
                    <input
                      id="vendor-value-input"
                      type="text"
                      value={vendorValue}
                      onChange={(e) => setVendorValue(e.target.value)}
                      placeholder="e.g. Nike or MyBrand"
                      style={{
                        width: "100%",
                        padding: "8px",
                        borderRadius: "6px",
                        border: "1px solid #c9cccf",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                )}

                {/* Basic Fixed Price Input */}
                {actionType === "BASIC_PRICE" && (
                  <div style={{ marginBottom: "16px" }}>
                    <label htmlFor="basic-price-input" style={{ display: "block", marginBottom: "6px", fontSize: "13px" }}>
                      Set Fixed Price ($):
                    </label>
                    <input
                      id="basic-price-input"
                      type="number"
                      step="0.01"
                      min="0"
                      value={basicPriceValue}
                      onChange={(e) => setBasicPriceValue(e.target.value)}
                      placeholder="e.g. 29.99"
                      style={{
                        width: "100%",
                        padding: "8px",
                        borderRadius: "6px",
                        border: "1px solid #c9cccf",
                        fontSize: "14px",
                      }}
                    />
                    <div style={{ fontSize: "12px", color: "#6d7175", marginTop: "6px" }}>
                      Sets this exact price on the selected products&apos; variants.
                    </div>
                  </div>
                )}

                {/* Price Adjustments */}
                {actionType === "PRICE" && (
                  <div style={{ marginBottom: "16px" }}>
                    {subscription.tier === "FREE" && (
                      <div
                        style={{
                          background: "#fdf3d8",
                          border: "1px solid #f2cf78",
                          borderRadius: "6px",
                          padding: "10px",
                          fontSize: "12px",
                          color: "#744210",
                          marginBottom: "14px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                      >
                        <StarIcon size={14} />
                        <span><strong>Growth (Pro) Feature:</strong> Price adjustments require a Growth or Scale subscription.</span>
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "12px" }}>
                      <div>
                        <label htmlFor="price-adj-type" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                          Adjustment Type:
                        </label>
                        <select
                          id="price-adj-type"
                          value={priceAdjType}
                          onChange={(e) => setPriceAdjType(e.target.value)}
                          style={{
                            width: "100%",
                            padding: "8px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "14px",
                          }}
                        >
                          <option value="PERCENT">Percentage (%)</option>
                          <option value="FIXED">Fixed Amount ($)</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="price-adj-val" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                          Amount ({priceAdjType === "PERCENT" ? "%" : "$"}):
                        </label>
                        <input
                          id="price-adj-val"
                          type="number"
                          step="any"
                          value={priceAdjValue}
                          onChange={(e) => setPriceAdjValue(e.target.value)}
                          placeholder="e.g. 10 or -5"
                          style={{
                            width: "100%",
                            padding: "8px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "14px",
                          }}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="price-rounding-select" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Psychological Rounding Rule:
                      </label>
                      <select
                        id="price-rounding-select"
                        value={priceRounding}
                        onChange={(e) => setPriceRounding(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      >
                        <option value="NONE">No Rounding (Exact Calculated Price)</option>
                        <option value="0.99">Round to .99 (e.g. $19.99)</option>
                        <option value="0.00">Round to Nearest Dollar (e.g. $20.00)</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* Compare-at-Price Adjustments */}
                {actionType === "COMPARE_PRICE" && (
                  <div style={{ marginBottom: "16px" }}>
                    {subscription.tier === "FREE" && (
                      <div
                        style={{
                          background: "#fdf3d8",
                          border: "1px solid #f2cf78",
                          borderRadius: "6px",
                          padding: "10px",
                          fontSize: "12px",
                          color: "#744210",
                          marginBottom: "14px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                      >
                        <StarIcon size={14} />
                        <span><strong>Growth (Pro) Feature:</strong> Compare-at-price adjustments require a Growth or Scale subscription.</span>
                      </div>
                    )}

                    <div style={{ marginBottom: "12px" }}>
                      <label htmlFor="compare-price-mode" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Compare-at-Price Action:
                      </label>
                      <select
                        id="compare-price-mode"
                        value={comparePriceMode}
                        onChange={(e) => setComparePriceMode(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      >
                        <option value="COPY_PRICE">Copy Current Price to Compare-at-Price</option>
                        <option value="PERCENT">Adjust by Percentage (%)</option>
                        <option value="FIXED">Set Fixed Compare-at-Price ($)</option>
                        <option value="CLEAR">Clear Compare-at-Price</option>
                      </select>
                    </div>

                    {(comparePriceMode === "PERCENT" || comparePriceMode === "FIXED") && (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                        <div>
                          <label htmlFor="compare-price-val" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                            {comparePriceMode === "PERCENT" ? "Percentage (%):" : "Fixed Price ($):"}
                          </label>
                          <input
                            id="compare-price-val"
                            type="number"
                            step="any"
                            value={comparePriceValue}
                            onChange={(e) => setComparePriceValue(e.target.value)}
                            placeholder={comparePriceMode === "PERCENT" ? "e.g. 20" : "e.g. 49.99"}
                            style={{
                              width: "100%",
                              padding: "8px",
                              borderRadius: "6px",
                              border: "1px solid #c9cccf",
                              fontSize: "14px",
                            }}
                          />
                        </div>
                        <div>
                          <label htmlFor="compare-price-rounding" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                            Rounding Rule:
                          </label>
                          <select
                            id="compare-price-rounding"
                            value={comparePriceRounding}
                            onChange={(e) => setComparePriceRounding(e.target.value)}
                            style={{
                              width: "100%",
                              padding: "8px",
                              borderRadius: "6px",
                              border: "1px solid #c9cccf",
                              fontSize: "14px",
                            }}
                          >
                            <option value="NONE">No Rounding</option>
                            <option value="0.99">Round to .99</option>
                            <option value="0.00">Round to Nearest Dollar</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* SKU Editing */}
                {actionType === "SKU" && (
                  <div style={{ marginBottom: "16px" }}>
                    {subscription.tier === "FREE" && (
                      <div
                        style={{
                          background: "#fdf3d8",
                          border: "1px solid #f2cf78",
                          borderRadius: "6px",
                          padding: "10px",
                          fontSize: "12px",
                          color: "#744210",
                          marginBottom: "14px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                      >
                        <StarIcon size={14} />
                        <span><strong>Growth (Pro) Feature:</strong> Bulk SKU editing requires a Growth or Scale subscription.</span>
                      </div>
                    )}

                    <div style={{ marginBottom: "12px" }}>
                      <label htmlFor="sku-mode-select" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        SKU Operation:
                      </label>
                      <select
                        id="sku-mode-select"
                        value={skuMode}
                        onChange={(e) => setSkuMode(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      >
                        <option value="PREFIX">Add Prefix to Existing SKU</option>
                        <option value="SUFFIX">Add Suffix to Existing SKU</option>
                        <option value="REPLACE">Find &amp; Replace in SKU</option>
                        <option value="SET">Set Base SKU (auto-numbers multi-variants)</option>
                        <option value="CLEAR">Clear All SKUs</option>
                      </select>
                    </div>

                    {(skuMode === "PREFIX" || skuMode === "SUFFIX" || skuMode === "SET") && (
                      <div>
                        <label htmlFor="sku-val-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                          {skuMode === "PREFIX" ? "Prefix:" : skuMode === "SUFFIX" ? "Suffix:" : "Base SKU:"}
                        </label>
                        <input
                          id="sku-val-input"
                          type="text"
                          value={skuValue}
                          onChange={(e) => setSkuValue(e.target.value)}
                          placeholder={skuMode === "PREFIX" ? "e.g. WIN-" : skuMode === "SUFFIX" ? "e.g. -2026" : "e.g. PROD-100"}
                          style={{
                            width: "100%",
                            padding: "8px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "14px",
                          }}
                        />
                      </div>
                    )}

                    {skuMode === "REPLACE" && (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                        <div>
                          <label htmlFor="sku-find-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                            Find in SKU:
                          </label>
                          <input
                            id="sku-find-input"
                            type="text"
                            value={skuFindText}
                            onChange={(e) => setSkuFindText(e.target.value)}
                            placeholder="e.g. OLD"
                            style={{
                              width: "100%",
                              padding: "8px",
                              borderRadius: "6px",
                              border: "1px solid #c9cccf",
                              fontSize: "14px",
                            }}
                          />
                        </div>
                        <div>
                          <label htmlFor="sku-replace-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                            Replace With:
                          </label>
                          <input
                            id="sku-replace-input"
                            type="text"
                            value={skuReplaceText}
                            onChange={(e) => setSkuReplaceText(e.target.value)}
                            placeholder="e.g. NEW"
                            style={{
                              width: "100%",
                              padding: "8px",
                              borderRadius: "6px",
                              border: "1px solid #c9cccf",
                              fontSize: "14px",
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Metafields Bulk Editor */}
                {actionType === "METAFIELD" && (
                  <div style={{ marginBottom: "16px" }}>
                    {subscription.tier === "FREE" && (
                      <div
                        style={{
                          background: "#fdf3d8",
                          border: "1px solid #f2cf78",
                          borderRadius: "6px",
                          padding: "10px",
                          fontSize: "12px",
                          color: "#744210",
                          marginBottom: "14px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                      >
                        <StarIcon size={14} />
                        <span><strong>Growth (Pro) Feature:</strong> Bulk metafield editing requires a Growth or Scale subscription.</span>
                      </div>
                    )}

                    <div style={{ marginBottom: "12px" }}>
                      <label htmlFor="metafield-mode-select" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Metafield Action:
                      </label>
                      <select
                        id="metafield-mode-select"
                        value={metafieldMode}
                        onChange={(e) => setMetafieldMode(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      >
                        <option value="SET">Set Static Metafield Value</option>
                        <option value="TEMPLATE">Dynamic Template / Copy Fields (Plus)</option>
                        <option value="APPEND">Append to Existing Value (Plus)</option>
                        <option value="DELETE">Delete / Clear Metafield</option>
                      </select>
                    </div>

                    {(metafieldMode === "TEMPLATE" || metafieldMode === "APPEND") &&
                      !plan.allowAdvancedMetafieldRules && (
                        <div
                          style={{
                            background: "#eef2ff",
                            border: "1px solid #c7d2fe",
                            borderRadius: "6px",
                            padding: "10px",
                            fontSize: "12px",
                            color: "#3730a3",
                            marginBottom: "12px",
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                          }}
                        >
                          <StarIcon size={14} />
                          <span><strong>Scale (Plus) Feature:</strong> Dynamic template and append metafield rules require the Scale (Plus) plan.</span>
                        </div>
                      )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "12px" }}>
                      <div>
                        <label htmlFor="metafield-namespace-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                          Namespace:
                        </label>
                        <input
                          id="metafield-namespace-input"
                          type="text"
                          value={metafieldNamespace}
                          onChange={(e) => setMetafieldNamespace(e.target.value)}
                          placeholder="e.g. custom"
                          style={{
                            width: "100%",
                            padding: "8px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "14px",
                          }}
                        />
                      </div>
                      <div>
                        <label htmlFor="metafield-key-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                          Key:
                        </label>
                        <input
                          id="metafield-key-input"
                          type="text"
                          value={metafieldKey}
                          onChange={(e) => setMetafieldKey(e.target.value)}
                          placeholder="e.g. material"
                          style={{
                            width: "100%",
                            padding: "8px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "14px",
                          }}
                        />
                      </div>
                    </div>

                    {metafieldMode !== "DELETE" && (
                      <>
                        <div style={{ marginBottom: "12px" }}>
                          <label htmlFor="metafield-type-select" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                            Metafield Type:
                          </label>
                          <select
                            id="metafield-type-select"
                            value={metafieldType}
                            onChange={(e) => setMetafieldType(e.target.value)}
                            style={{
                              width: "100%",
                              padding: "8px",
                              borderRadius: "6px",
                              border: "1px solid #c9cccf",
                              fontSize: "14px",
                            }}
                          >
                            <option value="single_line_text_field">Single-line text</option>
                            <option value="multi_line_text_field">Multi-line text</option>
                            <option value="number_integer">Integer</option>
                            <option value="number_decimal">Decimal</option>
                            <option value="boolean">Boolean (true / false)</option>
                            <option value="url">URL</option>
                            <option value="date">Date (YYYY-MM-DD)</option>
                            <option value="json">JSON</option>
                          </select>
                        </div>

                        <div>
                          <label htmlFor="metafield-value-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                            {metafieldMode === "TEMPLATE"
                              ? "Template Value:"
                              : metafieldMode === "APPEND"
                                ? "Text / Template to Append:"
                                : "Value:"}
                          </label>
                          <input
                            id="metafield-value-input"
                            type="text"
                            value={metafieldValue}
                            onChange={(e) => setMetafieldValue(e.target.value)}
                            placeholder={
                              metafieldMode === "TEMPLATE"
                                ? "e.g. {{title}} by {{vendor}} (${{price}})"
                                : metafieldType === "boolean"
                                  ? "true or false"
                                  : metafieldType === "date"
                                    ? "2026-12-31"
                                    : "Enter value..."
                            }
                            style={{
                              width: "100%",
                              padding: "8px",
                              borderRadius: "6px",
                              border: "1px solid #c9cccf",
                              fontSize: "14px",
                            }}
                          />
                          {(metafieldMode === "TEMPLATE" || metafieldMode === "APPEND") && (
                            <div style={{ fontSize: "11px", color: "#6d7175", marginTop: "6px" }}>
                              Placeholders: <code>{"{{title}}"}</code>, <code>{"{{vendor}}"}</code>,{" "}
                              <code>{"{{price}}"}</code>, <code>{"{{sku}}"}</code>, <code>{"{{tags}}"}</code>,{" "}
                              <code>{"{{status}}"}</code>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Text Find & Replace */}
                {actionType === "TEXT_REPLACE" && (
                  <div style={{ marginBottom: "16px" }}>
                    <div style={{ marginBottom: "12px" }}>
                      <label htmlFor="replace-scope-select" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Target Field:
                      </label>
                      <select
                        id="replace-scope-select"
                        value={replaceScope}
                        onChange={(e) => setReplaceScope(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      >
                        <option value="TITLE">Product Title Only</option>
                        <option value="DESCRIPTION">Product Description Only</option>
                        <option value="BOTH">Both Title & Description</option>
                      </select>
                    </div>

                    <div style={{ marginBottom: "12px" }}>
                      <label htmlFor="find-text-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Find Text:
                      </label>
                      <input
                        id="find-text-input"
                        type="text"
                        value={findText}
                        onChange={(e) => setFindText(e.target.value)}
                        placeholder="e.g. 2024 or Old Brand"
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      />
                    </div>

                    <div>
                      <label htmlFor="replace-text-input" style={{ display: "block", marginBottom: "4px", fontSize: "13px" }}>
                        Replace With:
                      </label>
                      <input
                        id="replace-text-input"
                        type="text"
                        value={replaceText}
                        onChange={(e) => setReplaceText(e.target.value)}
                        placeholder="e.g. 2026 or New Brand (leave blank to delete)"
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "1px solid #c9cccf",
                          fontSize: "14px",
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Schedule & Flash Sale Settings (Plus Feature) */}
                <div
                  style={{
                    background: "#f9fafb",
                    border: "1px solid #e1e3e5",
                    borderRadius: "8px",
                    padding: "14px 16px",
                    marginTop: "16px",
                    marginBottom: "8px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                    <div style={{ fontSize: "13px", fontWeight: "600", color: "#202223", display: "flex", alignItems: "center", gap: "6px" }}>
                      <ClockIcon size={15} /> Schedule &amp; Flash Sale (Auto-Revert)
                    </div>
                    {!plan.allowScheduledJobs && (
                      <span
                        style={{
                          fontSize: "11px",
                          fontWeight: "700",
                          background: "#eef2ff",
                          color: "#4f46e5",
                          padding: "2px 8px",
                          borderRadius: "10px",
                        }}
                      >
                        PLUS FEATURE
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: "12px", color: "#6d7175", marginBottom: "12px" }}>
                    Run this bulk operation at a future date, or automatically revert changes back after a promotional period.
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={isScheduledMode}
                        disabled={!plan.allowScheduledJobs}
                        onChange={(e) => {
                          setIsScheduledMode(e.target.checked);
                          setScheduleError(null);
                        }}
                      />
                      <span>Schedule for a future date &amp; time</span>
                    </label>

                    {isScheduledMode && (
                      <div style={{ paddingLeft: "24px" }}>
                        <input
                          type="datetime-local"
                          min={toLocalDateTimeInputValue(new Date(Date.now() + 60_000))}
                          value={scheduledDateTime}
                          onChange={(e) => {
                            setScheduledDateTime(e.target.value);
                            setScheduleError(null);
                          }}
                          style={{
                            padding: "6px 10px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "13px",
                          }}
                        />
                      </div>
                    )}

                    <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={isAutoRevertEnabled}
                        disabled={!plan.allowScheduledJobs}
                        onChange={(e) => {
                          setIsAutoRevertEnabled(e.target.checked);
                          setScheduleError(null);
                        }}
                      />
                      <span>Flash Sale: Automatically revert changes after promo ends</span>
                    </label>

                    {isAutoRevertEnabled && (
                      <div style={{ paddingLeft: "24px" }}>
                        <label
                          htmlFor="auto-revert-datetime"
                          style={{ display: "block", fontSize: "12px", color: "#6d7175", marginBottom: "4px" }}
                        >
                          Revert Date &amp; Time (Restore Original Values):
                        </label>
                        <input
                          id="auto-revert-datetime"
                          type="datetime-local"
                          min={
                            isScheduledMode && scheduledDateTime && !isNaN(new Date(scheduledDateTime).getTime())
                              ? toLocalDateTimeInputValue(new Date(new Date(scheduledDateTime).getTime() + 60_000))
                              : toLocalDateTimeInputValue(new Date(Date.now() + 60_000))
                          }
                          value={autoRevertDateTime}
                          onChange={(e) => {
                            setAutoRevertDateTime(e.target.value);
                            setScheduleError(null);
                          }}
                          style={{
                            padding: "6px 10px",
                            borderRadius: "6px",
                            border: "1px solid #c9cccf",
                            fontSize: "13px",
                          }}
                        />
                      </div>
                    )}

                    {scheduleError && (
                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: "6px",
                          background: "#fff4f4",
                          border: "1px solid #e0b3b2",
                          color: "#bf0711",
                          fontSize: "12px",
                          fontWeight: "500",
                        }}
                      >
                        {scheduleError}
                      </div>
                    )}
                  </div>
                </div>

                {modalFormError && (
                  <div
                    style={{
                      marginTop: "14px",
                      padding: "10px 12px",
                      borderRadius: "6px",
                      background: "#fff4f4",
                      border: "1px solid #e0b3b2",
                      color: "#bf0711",
                      fontSize: "13px",
                      fontWeight: "500",
                    }}
                  >
                    {modalFormError}
                  </div>
                )}

                {/* Modal Buttons: Config Step */}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "20px" }}>
                  <s-button type="button" onClick={() => setIsModalOpen(false)}>
                    Cancel
                  </s-button>
                  <s-button
                    type="button"
                    variant="primary"
                    onClick={() => {
                      if (!validateBulkActionInputs()) return;
                      if (!validateScheduleInputs()) return;
                      setModalStep("PREVIEW");
                    }}
                  >
                    Preview Changes →
                  </s-button>
                </div>
              </>
            ) : (
              /* Modal Step 2: PRE-EXECUTION IMPACT PREVIEW */
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
                  <h3 style={{ margin: 0, fontSize: "18px", color: "#202223" }}>
                    Impact Preview
                  </h3>
                  <span style={{ fontSize: "12px", background: "#f1f2f3", padding: "3px 8px", borderRadius: "10px", color: "#5c5f62" }}>
                    {selectedIds.length} Products Affected
                  </span>
                </div>

                <p style={{ fontSize: "13px", color: "#6d7175", margin: "0 0 16px 0" }}>
                  Review sample before/after changes below before applying them to Shopify.
                </p>

                {/* Sample Previews Table */}
                <div style={{ maxHeight: "250px", overflowY: "auto", border: "1px solid #e1e3e5", borderRadius: "8px", marginBottom: "16px" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", textAlign: "left" }}>
                    <thead>
                      <tr style={{ background: "#f6f6f7", borderBottom: "1px solid #e1e3e5" }}>
                        <th style={{ padding: "8px 10px" }}>Product</th>
                        <th style={{ padding: "8px 10px" }}>Current Value</th>
                        <th style={{ padding: "8px 10px" }}>New Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {products
                        .filter((p) => selectedIds.includes(p.id))
                        .slice(0, 4)
                        .map((prod) => {
                          let currentDisplay = "—";
                          let newDisplay = "—";

                          if (actionType === "STATUS") {
                            currentDisplay = prod.status;
                            newDisplay = targetStatus;
                          } else if (actionType === "VENDOR") {
                            currentDisplay = prod.vendor || "None";
                            newDisplay = vendorValue.trim() || "None";
                          } else if (actionType === "BASIC_PRICE") {
                            const firstVariant = prod.variants?.nodes?.[0];
                            const curPrice = parseFloat(firstVariant?.price || "0");
                            const nextPrice = Math.max(0, parseFloat(basicPriceValue || "0"));
                            currentDisplay = `$${curPrice.toFixed(2)}`;
                            newDisplay = `$${nextPrice.toFixed(2)}`;
                          } else if (actionType === "TAGS") {
                            const addList = tagsToAdd.split(",").map((t) => t.trim()).filter(Boolean);
                            const removeList = tagsToRemove.split(",").map((t) => t.trim()).filter(Boolean);
                            const currentTags = prod.tags || [];
                            const combined = Array.from(new Set([...currentTags, ...addList])).filter((t) => !removeList.includes(t));
                            currentDisplay = currentTags.length > 0 ? currentTags.slice(0, 3).join(", ") : "None";
                            newDisplay = combined.length > 0 ? combined.slice(0, 3).join(", ") : "None";
                          } else if (actionType === "PRICE") {
                            const firstVariant = prod.variants?.nodes?.[0];
                            const curPrice = parseFloat(firstVariant?.price || "0");
                            const adj = parseFloat(priceAdjValue || "0");
                            let calc = priceAdjType === "PERCENT" ? curPrice + (curPrice * (adj / 100)) : curPrice + adj;
                            calc = Math.max(0, calc);
                            if (priceRounding === "0.99") calc = Math.floor(calc) + 0.99;
                            else if (priceRounding === "0.00") calc = Math.round(calc);
                            currentDisplay = `$${curPrice.toFixed(2)}`;
                            newDisplay = `$${calc.toFixed(2)}`;
                          } else if (actionType === "COMPARE_PRICE") {
                            const firstVariant = prod.variants?.nodes?.[0];
                            const curPrice = parseFloat(firstVariant?.price || "0");
                            const curCompare = firstVariant?.compareAtPrice
                              ? `$${parseFloat(firstVariant.compareAtPrice).toFixed(2)}`
                              : "None";
                            currentDisplay = curCompare;

                            if (comparePriceMode === "CLEAR") {
                              newDisplay = "Cleared";
                            } else if (comparePriceMode === "COPY_PRICE") {
                              newDisplay = `$${curPrice.toFixed(2)}`;
                            } else {
                              const adj = parseFloat(comparePriceValue || "0");
                              let calc =
                                comparePriceMode === "FIXED"
                                  ? Math.max(0, adj)
                                  : Math.max(
                                    0,
                                    (firstVariant?.compareAtPrice
                                      ? parseFloat(firstVariant.compareAtPrice)
                                      : curPrice) *
                                    (1 + adj / 100)
                                  );
                              if (comparePriceRounding === "0.99") calc = Math.floor(calc) + 0.99;
                              else if (comparePriceRounding === "0.00") calc = Math.round(calc);
                              newDisplay = `$${calc.toFixed(2)}`;
                            }
                          } else if (actionType === "SKU") {
                            const firstVariant = prod.variants?.nodes?.[0];
                            const curSku = firstVariant?.sku || "";
                            currentDisplay = curSku || "None";
                            if (skuMode === "PREFIX") newDisplay = `${skuValue}${curSku}` || "None";
                            else if (skuMode === "SUFFIX") newDisplay = `${curSku}${skuValue}` || "None";
                            else if (skuMode === "REPLACE")
                              newDisplay = skuFindText ? curSku.replaceAll(skuFindText, skuReplaceText) : curSku || "None";
                            else if (skuMode === "SET")
                              newDisplay =
                                (prod.variants?.nodes?.length || 1) > 1 ? `${skuValue}-1` : skuValue || "None";
                            else if (skuMode === "CLEAR") newDisplay = "Cleared";
                          } else if (actionType === "METAFIELD") {
                            currentDisplay = `${metafieldNamespace}.${metafieldKey || "?"}`;
                            if (metafieldMode === "DELETE") {
                              newDisplay = "Deleted";
                            } else if (metafieldMode === "TEMPLATE" || metafieldMode === "APPEND") {
                              const v0 = prod.variants?.nodes?.[0] || {};
                              const previewVal = (metafieldValue || "")
                                .replaceAll("{{title}}", prod.title || "")
                                .replaceAll("{{vendor}}", prod.vendor || "")
                                .replaceAll("{{status}}", prod.status || "")
                                .replaceAll("{{tags}}", (prod.tags || []).join(", "))
                                .replaceAll("{{price}}", v0.price || "0.00")
                                .replaceAll("{{sku}}", v0.sku || "");
                              newDisplay =
                                metafieldMode === "APPEND"
                                  ? `Append: "${previewVal}"`
                                  : `${previewVal || "(empty)"}`;
                            } else {
                              newDisplay = `${metafieldValue || "(empty)"} (${metafieldType})`;
                            }
                          } else if (actionType === "TEXT_REPLACE") {
                            currentDisplay = prod.title;
                            newDisplay = findText ? prod.title.replaceAll(findText, replaceText) : prod.title;
                          }

                          return (
                            <tr key={prod.id} style={{ borderBottom: "1px solid #f1f2f3" }}>
                              <td style={{ padding: "8px 10px", fontWeight: "600", maxWidth: "160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {prod.title}
                              </td>
                              <td style={{ padding: "8px 10px", color: "#6d7175" }}>
                                {currentDisplay}
                              </td>
                              <td style={{ padding: "8px 10px", fontWeight: "600", color: "#008060" }}>
                                {newDisplay}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>

                {selectedIds.length > 4 && (
                  <div style={{ fontSize: "12px", color: "#6d7175", marginBottom: "16px", textAlign: "center" }}>
                    + {selectedIds.length - 4} more products will be updated with these rules.
                  </div>
                )}

                {/* Modal Buttons: Preview Step */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "20px" }}>
                  <s-button type="button" variant="tertiary" onClick={() => setModalStep("CONFIG")}>
                    ← Back to Edit
                  </s-button>
                  <div style={{ display: "flex", gap: "10px" }}>
                    <s-button type="button" onClick={() => setIsModalOpen(false)}>
                      Cancel
                    </s-button>
                    <s-button type="button" variant="primary" onClick={handleApplyBatch}>
                      Confirm & Apply to {selectedIds.length} Products
                    </s-button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Progress & Status Modal (Front and Center) */}
      {activeJob && (
        <div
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
            zIndex: 1100,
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
            {/* Status Icon - Only shown after 100% completion or on failure */}
            {activeJob.status === "FAILED" ? (
              <div style={{ marginBottom: "16px" }}>
                <div
                  style={{
                    width: "52px",
                    height: "52px",
                    margin: "0 auto",
                    borderRadius: "50%",
                    background: "#fed2d2",
                    color: "#bf0711",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "26px",
                    fontWeight: "bold",
                  }}
                >
                  <CloseIcon size={24} />
                </div>
              </div>
            ) : activeJob.status === "COMPLETED" && animatedProgress >= 100 ? (
              <div style={{ marginBottom: "16px" }}>
                <div
                  style={{
                    width: "52px",
                    height: "52px",
                    margin: "0 auto",
                    borderRadius: "50%",
                    background: "#cbe8d2",
                    color: "#108043",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "26px",
                    fontWeight: "bold",
                  }}
                >
                  <CheckIcon size={26} />
                </div>
              </div>
            ) : null}

            {/* Modal Heading */}
            <h3
              style={{
                margin: "0 0 6px 0",
                fontSize: "18px",
                color: activeJob.status === "FAILED" ? "#bf0711" : "#202223",
              }}
            >
              {activeJob.status === "FAILED"
                ? "Bulk Operation Failed"
                : activeJob.status === "COMPLETED"
                  ? "Changes Applied Successfully!"
                  : "Applying Changes..."}
            </h3>

            <p style={{ margin: "0 0 20px 0", fontSize: "13px", color: activeJob.status === "FAILED" ? "#bf0711" : "#6d7175" }}>
              {activeJob.status === "FAILED"
                ? (activeJob.errorMessage || "An error occurred while processing the bulk operation.")
                : activeJob.status === "COMPLETED"
                  ? `Finished updating all ${activeJob.totalItems || activeJob.processedItems || ""} items.`
                  : `Processing ${activeJob.totalItems || "selected"} products. Please do not close this window.`}
            </p>

            {/* Progress Bar & Percentage: ONLY displayed if NOT failed */}
            {activeJob.status !== "FAILED" && (
              <>
                <div
                  style={{
                    width: "100%",
                    height: "12px",
                    background: "#f1f2f3",
                    borderRadius: "6px",
                    overflow: "hidden",
                    marginBottom: "10px",
                    boxShadow: "inset 0 1px 3px rgba(0,0,0,0.1)",
                  }}
                >
                  <div
                    style={{
                      width: `${animatedProgress}%`,
                      height: "100%",
                      background:
                        activeJob.status === "COMPLETED"
                          ? "#108043"
                          : "linear-gradient(90deg, #008060, #108043)",
                      transition: "width 0.35s ease-out",
                      borderRadius: "6px",
                    }}
                  />
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "13px",
                    fontWeight: "600",
                    color: "#202223",
                    marginBottom: "24px",
                  }}
                >
                  <span>{animatedProgress}% complete</span>
                  <span style={{ fontWeight: "400", color: "#6d7175" }}>
                    {activeJob.processedItems || Math.round(((activeJob.totalItems || 1) * animatedProgress) / 100)} / {activeJob.totalItems || ""} items
                  </span>
                </div>
              </>
            )}

            {/* Close / Dismiss Action */}
            {activeJob.status !== "RUNNING" && (
              <s-button
                type="button"
                variant={activeJob.status === "FAILED" ? "secondary" : "primary"}
                onClick={() => {
                  setActiveJob(null);
                  setAnimatedProgress(0);
                }}
              >
                {activeJob.status === "FAILED" ? "Close" : "Done"}
              </s-button>
            )}
          </div>
        </div>
      )}

      {/* CSV/JSONL File Import Modal */}
      {isImportModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: "rgba(0, 0, 0, 0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
          }}
        >
          <div
            style={{
              background: "#ffffff",
              borderRadius: "12px",
              padding: "24px",
              width: "560px",
              maxWidth: "92vw",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
              <span style={{ fontSize: "18px", fontWeight: "600", color: "#202223" }}>
                Import Catalog Updates (CSV / JSONL)
              </span>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                style={{
                  background: "none",
                  border: "none",
                  fontSize: "18px",
                  cursor: "pointer",
                  color: "#6d7175",
                }}
              >
                <CloseIcon size={16} />
              </button>
            </div>

            {/* Plan Access Gate Check Banner */}
            {!plan.allowImportFile && (
              <div
                style={{
                  background: "#fff4e5",
                  border: "1px solid #fed29c",
                  borderRadius: "8px",
                  padding: "12px 16px",
                  marginBottom: "16px",
                  fontSize: "13px",
                  color: "#6e4000",
                }}
              >
                <strong>Pro Plan Feature:</strong> File import is available on the Growth (Pro) plan or higher. You are currently on the <strong>{plan.name}</strong>.
                <div style={{ marginTop: "8px" }}>
                  <a
                    href="/app/pricing"
                    style={{
                      color: "#005bd3",
                      fontWeight: "600",
                      textDecoration: "underline",
                    }}
                  >
                    View Upgrade Plans →
                  </a>
                </div>
              </div>
            )}

            {importError && (
              <div
                style={{
                  background: "#fdf2f2",
                  border: "1px solid #f8b4b4",
                  borderRadius: "8px",
                  padding: "10px 14px",
                  marginBottom: "16px",
                  fontSize: "13px",
                  color: "#991b1b",
                }}
              >
                {importError}
              </div>
            )}

            {/* Template Download Assistance Box */}
            <div
              style={{
                background: "#f4f6f8",
                border: "1px solid #dfe3e8",
                borderRadius: "8px",
                padding: "12px 14px",
                marginBottom: "16px",
                fontSize: "13px",
              }}
            >
              <div style={{ fontWeight: "600", color: "#202223", marginBottom: "4px" }}>
                Need a pre-formatted template?
              </div>
              <div style={{ color: "#6d7175", fontSize: "12px", marginBottom: "10px" }}>
                Download a CSV file pre-formatted with your store&apos;s product IDs, titles, current tags, and prices. Edit it in Excel or Google Sheets, then upload it below.
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => handleDownloadCsvTemplate(true)}
                  style={{
                    background: "#ffffff",
                    border: "1px solid #c9cccf",
                    borderRadius: "6px",
                    padding: "6px 12px",
                    fontSize: "12px",
                    fontWeight: "600",
                    color: "#005bd3",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <DownloadIcon size={13} /> Export Store Products CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadCsvTemplate(false)}
                  style={{
                    background: "none",
                    border: "1px solid #dfe3e8",
                    borderRadius: "6px",
                    padding: "6px 12px",
                    fontSize: "12px",
                    color: "#5c5f62",
                    cursor: "pointer",
                  }}
                >
                  Download Blank Sample Template
                </button>
              </div>
            </div>

            <div style={{ marginBottom: "16px" }}>
              <label
                htmlFor="import-file-input"
                style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "6px", color: "#202223" }}
              >
                Choose File (.csv or .jsonl)
              </label>
              <input
                id="import-file-input"
                type="file"
                accept=".csv,.jsonl,.json"
                onChange={handleFileUpload}
                style={{
                  display: "block",
                  width: "100%",
                  padding: "8px",
                  border: "1px dashed #8c9196",
                  borderRadius: "6px",
                  background: "#fafbfb",
                  cursor: "pointer",
                  fontSize: "13px",
                }}
              />
              <span style={{ display: "block", fontSize: "12px", color: "#6d7175", marginTop: "6px" }}>
                Accepted columns: <code>id</code> (or <code>product_id</code>), <code>title</code>, <code>status</code>, <code>tags</code>, <code>vendor</code>, <code>price</code>, <code>compare_at_price</code>
              </span>
            </div>

            {importFile && (
              <div
                style={{
                  background: "#f0f7ff",
                  border: "1px solid #b4dbff",
                  borderRadius: "6px",
                  padding: "10px 12px",
                  fontSize: "12px",
                  color: "#004085",
                  marginBottom: "16px",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <DocumentIcon size={15} />
                <span><strong>Selected:</strong> {importFile.name} ({(importFile.size / 1024).toFixed(1)} KB, {importFileType.toUpperCase()})</span>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "20px" }}>
              <s-button type="button" variant="secondary" onClick={() => setIsImportModalOpen(false)}>
                Cancel
              </s-button>
              <s-button
                type="button"
                variant="primary"
                disabled={!importFile || !plan.allowImportFile}
                onClick={handleSubmitImport}
              >
                Execute Bulk Import
              </s-button>
            </div>
          </div>
        </div>
      )}
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
