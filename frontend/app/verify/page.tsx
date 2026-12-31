"use client";

import { useState, useEffect, Suspense, useRef, MouseEvent } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  CheckCircle2,
  Building2,
  PackageCheck,
  Clock,
  ShieldCheck,
  BookmarkPlus,
  ChevronLeft,
  AlertTriangle,
  CirclePlus,
  CloudOff,
  RotateCw,
} from "lucide-react";
import { verifyScan } from "@/api/batch.api";
import { verifyOnBlockchain, deriveUnitHash } from "@/api/web3-client";
import {
  classifyBackendError,
  isExpired,
  isUnitInBatch,
  parseUnitCode,
} from "@/lib/verify-result";
import { getVisitorId } from "@/lib/visitor";
import { resolveMediaUrl } from "@/lib/media-url";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useAuth } from "@/contexts/auth-context";
import { useAgent } from "@/contexts/agent-context";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { AppShell } from "@/components/layout/app-shell";
import { AppSidebar, MobileAppSidebar } from "@/components/layout/app-sidebar";
import {
  CUSTOMER_NAV_GROUPS,
  MANUFACTURER_NAV_GROUPS,
} from "@/lib/constants/navigation";
import { VideoScanner } from "@/components/verify/video-scanner";
import { UploadScanner } from "@/components/verify/upload-scanner";
import { useDevice } from "@/hooks/use-device";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { SaveMedicineDialog } from "@/components/verify/save-medicine-dialog";
import { DocumentViewerDialog } from "@/components/common/document-viewer";
import { Html5Qrcode } from "html5-qrcode";

interface ScanResult {
  isValid: boolean;
  product?: {
    productId: string;
    productName: string;
    description?: string;
    brand: string;
    batchNumber: string;
    manufactureDate: string;
    expiryDate?: string;
    composition?: string;
    images: string[];
    customerVisibleImages?: number[];
    unitIndex: number;
    unitNumber: number;
    totalUnits: number;
  };
  scanCount?: number;
  isRecalled?: boolean;
  isExpired?: boolean;
  blockchainHash?: string;
  isSuspicious?: boolean;
  suspiciousReason?: string | null;
}

type ScanView = "camera" | "upload";

// ── NEW: Extracted Interactive Card Component ─────────────────────────────
function InteractiveResultCard({
  product,
  scanStats,
  isMobileDevice,
  isAuthenticated,
  isInvalid = false,
  isRecalled = false,
  isExpired = false,
  errorTitle,
  errorDescription,
}: {
  product: ScanResult["product"] | null;
  scanStats: {
    isSuspicious: boolean;
    count: number | null;
    blockchainHash: string;
    suspiciousReason?: string | null;
  };
  isMobileDevice: boolean;
  isAuthenticated: boolean;
  isInvalid?: boolean;
  isRecalled?: boolean;
  isExpired?: boolean;
  errorTitle?: string;
  errorDescription?: string;
}) {
  const isBlocked = isInvalid || isRecalled || isExpired;
  const cardRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const [glow, setGlow] = useState({ x: 0, y: 0, opacity: 0 });
  const [isHovered, setIsHovered] = useState(false);

  const handleCardMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!cardRef.current || isMobileDevice) return;
    const rect = cardRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    const rotateX = -((y - centerY) / centerY) * 8;
    const rotateY = ((x - centerX) / centerX) * 8;

    setTilt({ x: rotateX, y: rotateY });
    setGlow({ x, y, opacity: 1 });
    setIsHovered(true);
  };

  const resetCardPosition = () => {
    setTilt({ x: 0, y: 0 });
    setGlow((prev) => ({ ...prev, opacity: 0 }));
    setIsHovered(false);
  };

  const handleCardMouseLeave = () => {
    if (isMobileDevice) return;
    resetCardPosition();
  };

  return (
    <div style={{ perspective: "1000px" }} className="w-full">
      <div
        ref={cardRef}
        role="button"
        tabIndex={0}
        aria-label="Reset card position"
        onMouseMove={handleCardMouseMove}
        onMouseLeave={handleCardMouseLeave}
        onClick={resetCardPosition}
        onTouchEnd={resetCardPosition}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            resetCardPosition();
          }
        }}
        style={{
          transform:
            isHovered && !isMobileDevice
              ? `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg)`
              : "none",
          transition:
            isHovered && !isMobileDevice ? "none" : "transform 0.5s ease-out",
          transformStyle: "preserve-3d",
          cursor: "pointer",
        }}
        className={cn(
          "group relative overflow-hidden rounded-3xl p-6 sm:p-12 shadow-xl border transition-all duration-300 bg-card text-card-foreground",
          isBlocked
            ? "border-destructive/30 shadow-destructive/10"
            : scanStats.isSuspicious
              ? "border-amber-500/30 shadow-amber-900/10"
              : "border-green-500/30 shadow-green-900/10",
        )}
      >
        <div
          className={cn(
            "absolute inset-0 opacity-10 pointer-events-none z-0",
            isBlocked
              ? "bg-destructive"
              : scanStats.isSuspicious
                ? "bg-amber-500"
                : "bg-green-500",
          )}
        />

        {!isMobileDevice && (
          <div
            className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
            style={{
              opacity: glow.opacity,
              background: `radial-gradient(circle 300px at ${glow.x}px ${glow.y}px, ${
                isBlocked
                  ? "rgba(239, 68, 68, 0.15)"
                  : scanStats.isSuspicious
                    ? "rgba(245, 158, 11, 0.15)"
                    : "rgba(16, 185, 129, 0.15)"
              }, transparent)`,
            }}
          />
        )}

        <div className="absolute top-0 right-0 p-6 sm:p-12 opacity-5 pointer-events-none z-0">
          {isBlocked ? (
            <AlertTriangle className="w-32 h-32 sm:w-48 sm:h-48" />
          ) : scanStats.isSuspicious ? (
            <AlertTriangle className="w-32 h-32 sm:w-48 sm:h-48" />
          ) : (
            <CheckCircle2
              className="w-32 h-32 sm:w-48 sm:h-48"
              aria-hidden="true"
            />
          )}
        </div>

        <div
          className="relative z-10 flex flex-col h-full min-h-[180px] sm:min-h-[200px] justify-between pointer-events-none"
          style={{ transform: !isMobileDevice ? "translateZ(30px)" : "none" }}
        >
          <div className="flex justify-between items-start">
            <div className="w-full">
              <Badge
                variant="outline"
                className={cn(
                  "mb-4 px-3 py-1 font-bold text-[10px] backdrop-blur-sm",
                  isBlocked
                    ? "bg-destructive/10 text-destructive border-destructive/30"
                    : scanStats.isSuspicious
                      ? "bg-amber-500/10 text-amber-600 border-amber-500/30"
                      : "bg-green-500/10 text-green-600 border-green-500/30",
                )}
              >
                {isRecalled
                  ? "Safety Recall • DO NOT USE"
                  : isInvalid
                    ? "Invalid Product • Warning"
                    : isExpired
                      ? "Expired • DO NOT USE"
                    : scanStats.isSuspicious
                      ? "Warning • High Scans"
                      : "Authentic Product"}
              </Badge>
              <h2 className="text-3xl sm:text-5xl font-black tracking-tight leading-none mb-2 break-words text-balance">
                {isInvalid ? errorTitle : product?.productName}
              </h2>
              <p className="text-muted-foreground text-sm sm:text-base font-medium tracking-tight break-words pr-4">
                {isInvalid
                  ? errorDescription
                  : isAuthenticated
                    ? product?.brand
                    : "Authenticated Manufacturer"}
              </p>
              {product?.composition && (
                <div className="mt-4 flex items-center gap-2 text-xs font-bold text-primary/60 bg-primary/5 w-fit px-3 py-1 rounded-full border border-primary/10">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  {product.composition}
                </div>
              )}
            </div>
          </div>

          <div className="mt-8 sm:mt-12 flex flex-col sm:flex-row sm:justify-between sm:items-end gap-4 overflow-hidden border-t border-border/50 pt-6">
            <div className="flex-1 w-full">
              <p className="text-muted-foreground text-[10px] font-bold mb-1">
                Batch of medicines
              </p>
              <p className="font-mono text-lg sm:text-xl tracking-[0.2em] font-black break-all">
                {isAuthenticated
                  ? product?.batchNumber?.toUpperCase()
                  : product?.batchNumber
                    ? `${product.batchNumber.slice(0, 3)}***${product.batchNumber.slice(-1)}`
                    : "****"}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-muted-foreground text-[10px] font-bold mb-1">
                Exp. date
              </p>
              <p className="font-mono text-sm sm:text-base tracking-wider font-bold">
                {product?.expiryDate
                  ? new Date(product.expiryDate).toLocaleDateString(undefined, {
                      month: "2-digit",
                      year: "2-digit",
                    })
                  : "00/00"}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────

function VerifyContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [scanned, setScanned] = useState(false);
  const [qrInput, setQrInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [product, setProduct] = useState<ScanResult["product"] | null>(null);
  const [scanStats, setScanStats] = useState({
    count: 0 as number | null,
    blockchainHash: "",
    isSuspicious: false,
    suspiciousReason: "",
  });
  const [verificationStatus, setVerificationStatus] = useState({
    isInvalid: false,
    isRecalled: false,
    isExpired: false,
    errorTitle: "",
    errorDescription: "",
  });
  const { user, isAuthenticated } = useAuth();
  const { setActiveData } = useAgent();
  const [showLoginDialog, setShowLoginDialog] = useState(false);
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [selectedImage, setSelectedImage] = useState<{
    url: string;
    label: string;
  } | null>(null);
  const [showImageViewer, setShowImageViewer] = useState(false);
  const [backendNotice, setBackendNotice] = useState("");
  // Set when the blockchain could not be asked: neither a good nor a bad result
  const [isUnconfirmed, setIsUnconfirmed] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  const { isMobileDevice, hasCameraAPI } = useDevice();

  const defaultView: ScanView = isMobileDevice ? "camera" : "upload";
  const [scanView, setScanView] = useState<ScanView | null>(null);

  useEffect(() => {
    const autoScanSalt =
      searchParams.get("s") ||
      searchParams.get("salt") ||
      searchParams.get("id");
    if (autoScanSalt && !scanned && !loading) {
      setQrInput(autoScanSalt);
      handleScan(autoScanSalt);
    }
  }, [searchParams]); // eslint-disable-line

  useEffect(() => {
    const mode = searchParams.get("mode");
    if (mode === "camera") {
      setScanView("camera");
      return;
    }
    if (mode === "upload") {
      setScanView("upload");
      return;
    }

    setScanView(defaultView);
    return () => abortControllerRef.current?.abort();
  }, [isMobileDevice, searchParams, defaultView]);

  const handleScan = async (overrideSalt?: string) => {
    const saltToVerify = overrideSalt || qrInput;
    if (!saltToVerify) return;

    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setBackendNotice("");
    setIsUnconfirmed(false);

    const rejectCode = (errorTitle: string, errorDescription: string) => {
      setProduct(null);
      setScanStats({
        count: 0,
        blockchainHash: "",
        isSuspicious: false,
        suspiciousReason: "",
      });
      setVerificationStatus({
        isInvalid: true,
        isRecalled: false,
        isExpired: false,
        errorTitle,
        errorDescription,
      });
      setScanned(true);
    };

    try {
      const code = parseUnitCode(saltToVerify);
      if (!code) {
        rejectCode("Invalid QR Code", "This code is not a valid unit code.");
        return;
      }
      const { batchSalt, unitIndex, unitHash: providedUnitHash } = code;

      // Client-side Integrity check
      if (providedUnitHash) {
        const expectedHash = await deriveUnitHash(batchSalt, unitIndex);
        if (providedUnitHash !== expectedHash) {
          rejectCode(
            "Tampered QR Code",
            "This sequence has been altered. Cryptographic integrity check failed.",
          );
          return;
        }
      }

      // 3. Blockchain Verification (Primary Source of Truth)
      const blockchainResult = await verifyOnBlockchain(
        batchSalt,
        controller.signal,
      );

      if (blockchainResult.isUnreachable) {
        // The database can still name the product or know about a recall, but it
        // cannot confirm that the product is genuine
        const saved: ScanResult | null = await verifyScan(
          saltToVerify,
          getVisitorId(),
          controller.signal,
        ).catch((err: any) => {
          if (err.name === "AbortError") throw err;
          return null;
        });
        const isBlockedInDatabase = !!(saved?.isRecalled || saved?.isExpired);
        setProduct(saved?.product ?? null);
        setScanStats({
          count: saved?.scanCount ?? null,
          blockchainHash: "Not checked",
          isSuspicious: false,
          suspiciousReason: "",
        });
        setVerificationStatus({
          isInvalid: false,
          isRecalled: !!saved?.isRecalled,
          isExpired: !!saved?.isExpired,
          errorTitle: "",
          errorDescription: "",
        });
        if (isBlockedInDatabase) {
          setBackendNotice(
            "Could not reach the blockchain. This result comes from our database only.",
          );
        }
        setIsUnconfirmed(!isBlockedInDatabase);
        setScanned(true);
        return;
      }

      if (!blockchainResult.isValid || !blockchainResult.record) {
        rejectCode(
          "Product Not Found",
          "This product is not registered on the ChainTrust blockchain network.",
        );
        return;
      }

      if (!isUnitInBatch(unitIndex, blockchainResult.record.quantity)) {
        rejectCode(
          "Unit Not In Batch",
          "This unit number is outside the batch registered on the blockchain.",
        );
        return;
      }

      let finalProduct: ScanResult["product"] = {
        productId: blockchainResult.record.blockchainId,
        productName: blockchainResult.record.productName,
        brand: blockchainResult.record.manufacturerName,
        batchNumber: blockchainResult.record.batchId,
        manufactureDate: new Date(
          blockchainResult.record.timestamp,
        ).toISOString(),
        images: blockchainResult.record.images || [],
        composition: "",
        unitIndex,
        unitNumber: unitIndex + 1,
        totalUnits: 0,
        expiryDate: blockchainResult.record.expiryDate
          ? new Date(blockchainResult.record.expiryDate).toISOString()
          : undefined,
      };

      let finalStats = {
        count: null as number | null,
        blockchainHash: blockchainResult.record.transactionHash || "Verified",
        isSuspicious: false,
        suspiciousReason: "",
      };

      const isRecalled = blockchainResult.isRecalled;
      let expired = isExpired(blockchainResult.record.expiryDate);

      // 4. Enrich from Backend if possible
      try {
        const result: ScanResult = await verifyScan(
          saltToVerify,
          getVisitorId(),
          controller.signal,
        );
        if (result.product) {
          finalProduct = { ...finalProduct, ...result.product };
          finalStats = {
            count: result.scanCount || 1,
            blockchainHash: result.blockchainHash || finalStats.blockchainHash,
            isSuspicious: result.isSuspicious || false,
            suspiciousReason: result.suspiciousReason || "",
          };
          expired = expired || !!result.isExpired;
        }
      } catch (err: any) {
        if (err.name === "AbortError") throw err;
        const failure = classifyBackendError(err);
        // A recall on the blockchain is shown whatever the backend says
        if (failure === "invalid" && !isRecalled) {
          rejectCode("Verification Failed", err.message);
          return;
        }
        if (failure === "batch_unknown") {
          setBackendNotice(
            "The manufacturer's record is no longer available, so the scan history of this unit could not be checked. Showing the blockchain record.",
          );
        } else if (failure === "rate_limited") {
          setBackendNotice(
            "Too many checks from this network. Showing blockchain records only; this scan was not tracked.",
          );
        } else if (failure === "unreachable") {
          setBackendNotice(
            "Primary database unavailable. Showing blockchain records only. High-precision scan tracking is currently offline.",
          );
        }
      }

      setProduct(finalProduct);
      setScanStats(finalStats);
      setVerificationStatus({
        isInvalid: false,
        isRecalled,
        isExpired: expired,
        errorTitle: isRecalled ? "Safety Recall" : "",
        errorDescription: isRecalled
          ? "CRITICAL: This batch of medicines has been recalled by the manufacturer. Do not consume."
          : "",
      });
      setScanned(true);

      if (searchParams.has("salt") || searchParams.has("id")) {
        // Persist salt in AgentContext before clearing from URL so AI can see it
        setActiveData({
          salt: saltToVerify,
          product: finalProduct,
          stats: finalStats,
        });
        router.replace("/verify", { scroll: false });
      }
    } catch (err: any) {
      if (err.name === "AbortError") return;
      toast.error(err.message || "Verification failed");
      setScanned(false);
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false);
      }
    }
  };

  const handleSaveToCabinet = async () => {
    if (!isAuthenticated) {
      setShowLoginDialog(true);
      return;
    }
    setShowSaveDialog(true);
  };

  const onScanSuccess = (decodedText: string) => {
    try {
      const url = new URL(decodedText);
      const isVerifyPath = url.pathname.includes("/verify");
      const hasSalt =
        url.searchParams.has("s") ||
        url.searchParams.has("salt") ||
        url.searchParams.has("id");

      if (!isVerifyPath || !hasSalt) {
        toast.error("Unrecognized QR Code");
        return;
      }

      const salt =
        url.searchParams.get("s") ||
        url.searchParams.get("salt") ||
        url.searchParams.get("id");
      if (salt) {
        setQrInput(salt);
        handleScan(salt);
      }
    } catch {
      if (decodedText.includes(":")) {
        setQrInput(decodedText);
        handleScan(decodedText);
      } else {
        toast.error("Invalid Format");
      }
    }
  };

  // ── Global Paste Listener (Moved to page level for consistent cross-view availability) ──
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      // Avoid intercepting if user is in an input
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;

      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            setLoading(true);
            try {
              // We use a dedicated hidden region for global paste scanning
              const html5QrCode = new Html5Qrcode("qr-global-paste-region");
              const decodedText = await html5QrCode.scanFile(file, true);
              onScanSuccess(decodedText);
            } catch (err) {
              toast.error("No QR code detected in pasted image.");
            } finally {
              setLoading(false);
            }
            return;
          }
        }
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [onScanSuccess]);

  if (scanView === null) {
    return (
      <div className="h-screen bg-background flex flex-col items-center justify-center">
        <div className="relative h-14 w-14">
          <div className="absolute inset-0 rounded-full border-4 border-primary/20" />
          <div className="absolute inset-0 rounded-full border-4 border-primary border-t-transparent animate-spin" />
        </div>
      </div>
    );
  }

  const isBlocked =
    verificationStatus.isInvalid ||
    verificationStatus.isRecalled ||
    verificationStatus.isExpired;
  const isManufacturer = !!user && user.role !== "customer";
  const isMobileFullscreenCamera =
    isMobileDevice && scanView === "camera" && !scanned && !loading;

  return (
    <div
      className={cn(
        "relative font-sans h-full flex flex-col",
        !isAuthenticated && "layout-contained bg-muted/30 min-h-screen",
      )}
    >
      {!isAuthenticated && !isMobileFullscreenCamera && (
        <div className="absolute inset-0 bg-grid-pattern-global opacity-30 pointer-events-none" />
      )}
      {!isAuthenticated && !isMobileFullscreenCamera && (
        <header className="h-14 lg:h-16 border-b bg-background/80 backdrop-blur-md flex items-center px-4 lg:px-8 shrink-0 z-20">
          <Link href="/" className="flex items-center gap-2 group">
            <ChevronLeft
              className="h-5 w-5 text-muted-foreground group-hover:text-primary transition-colors"
              aria-hidden="true"
            />
            <span className="font-bold text-lg tracking-tight text-foreground">
              ChainTrust <span className="text-primary">Verify</span>
            </span>
          </Link>
        </header>
      )}

      <main className="overflow-hidden relative flex-1 flex flex-col">
        {loading ? (
          <LoadingScreen
            message="Verifying with Blockchain..."
            className="flex-1"
          />
        ) : !scanned ? (
          <div
            className={cn(
              "flex-1 flex flex-col animate-in fade-in slide-in-from-bottom-4 duration-300",
              isMobileFullscreenCamera
                ? "p-0"
                : !isAuthenticated && "p-4 sm:p-8",
              "min-h-0",
            )}
          >
            {isMobileFullscreenCamera ? (
              <VideoScanner
                isMobileDevice={true}
                onScanSuccess={onScanSuccess}
                onSwitchToUpload={() => setScanView("upload")}
                onClose={() => router.back()}
              />
            ) : (
              <div className="max-w-3xl mx-auto w-full flex-1 flex flex-col min-h-0 gap-6 justify-center">
                <div className="flex-1 max-h-[600px] flex flex-col items-center justify-center bg-card/50 rounded-3xl border border-border/50 border-dashed p-4 sm:p-8 shadow-sm relative overflow-hidden">
                  {scanView === "camera" ? (
                    <VideoScanner
                      isMobileDevice={false}
                      onScanSuccess={onScanSuccess}
                      onSwitchToUpload={() => setScanView("upload")}
                      onClose={() => setScanView("upload")}
                    />
                  ) : (
                    <UploadScanner
                      onScanSuccess={onScanSuccess}
                      onSwitchToCamera={
                        hasCameraAPI ? () => setScanView("camera") : undefined
                      }
                    />
                  )}
                </div>
                <p className="text-center text-[10px] sm:text-xs font-bold tracking-tight text-muted-foreground/50 px-4">
                  Secure Blockchain Verification • Decentralized Safety Analysis
                </p>
              </div>
            )}
          </div>
        ) : (
          <div
            className={cn(
              "flex flex-col flex-1 min-h-0 animate-in fade-in zoom-in-95 duration-500",
              !isAuthenticated && "p-4 sm:p-8 lg:p-0",
            )}
          >
            <div className="max-w-4xl mx-auto w-full flex-1 flex flex-col min-h-0 mt-2 sm:mt-8 px-2 sm:px-6 relative z-10">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6 mb-6 sm:mb-8">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-foreground">
                    Verification result
                  </h2>
                  <p className="text-muted-foreground text-sm font-medium mt-1">
                    {verificationStatus.isInvalid
                      ? "This code did not pass verification"
                      : isUnconfirmed || scanStats.blockchainHash === "Not checked"
                        ? "Blockchain record not checked"
                        : `Blockchain record confirmed for ${product?.productName}`}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setScanned(false);
                      setScanView(defaultView);
                    }}
                    className="rounded-full px-6 w-full sm:w-auto h-12 sm:h-10 font-bold active:scale-95 transition-all"
                  >
                    <CirclePlus className="mr-2 h-5 w-5 sm:h-4 sm:w-4" />
                    Scan new
                  </Button>
                  {!isManufacturer && !isUnconfirmed && !verificationStatus.isInvalid && (
                    <Button
                      onClick={handleSaveToCabinet}
                      className="rounded-full shadow-lg shadow-primary/20 bg-primary hover:bg-primary/90 px-6 transition-all duration-300 w-full sm:w-auto h-12 sm:h-10 active:scale-95"
                    >
                      <BookmarkPlus
                        className="mr-2 h-5 w-5 sm:h-4 sm:w-4"
                        aria-hidden="true"
                      />
                      Save to My Medicines
                    </Button>
                  )}
                </div>
              </div>

              {isUnconfirmed ? (
                <Card className="p-6 sm:p-8 rounded-3xl border-border/50 bg-muted/50 shadow-sm flex flex-col items-center text-center gap-3">
                  <CloudOff
                    className="h-8 w-8 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <h3 className="text-xl font-black">
                    Could Not Reach the Blockchain
                  </h3>
                  <p className="text-sm text-muted-foreground max-w-md">
                    We could not check this medicine right now. This says
                    nothing about whether it is genuine. Check your connection
                    and try again.
                  </p>
                  {product && (
                    <p className="text-sm text-muted-foreground max-w-md">
                      Only our database could be checked. It lists this code as
                      unit #{product.unitNumber} of {product.productName}.
                    </p>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleScan()}
                    className="rounded-full px-4 font-bold active:scale-95 transition-all"
                  >
                    <RotateCw className="mr-2 h-4 w-4" aria-hidden="true" />
                    Try Again
                  </Button>
                </Card>
              ) : (
              <div className="flex-1 flex flex-col gap-6 sm:gap-8 pb-12">
                {backendNotice && (
                  <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 flex items-center gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
                    <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
                    <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
                      {backendNotice}
                    </p>
                  </div>
                )}
                <InteractiveResultCard
                  product={product}
                  scanStats={scanStats}
                  isMobileDevice={isMobileDevice}
                  isAuthenticated={isAuthenticated}
                  isInvalid={verificationStatus.isInvalid}
                  isRecalled={verificationStatus.isRecalled}
                  isExpired={verificationStatus.isExpired}
                  errorTitle={verificationStatus.errorTitle}
                  errorDescription={verificationStatus.errorDescription}
                />

                {/* Product Media Gallery placed outside the card */}
                {product?.images && product.images.length > 0 && (
                  <div className="animate-in fade-in slide-in-from-bottom-2 duration-500 delay-150 p-6 sm:p-8 bg-card/50 border border-border/50 rounded-3xl shadow-sm">
                    <div className="flex items-center justify-between mb-4 px-1">
                      <p className="text-muted-foreground text-[10px] font-black uppercase tracking-wider">
                        Product media assets
                      </p>
                      <div className="flex gap-1.5">
                        {product.images.map((_, i) => (
                          <div
                            key={i}
                            className="h-1 w-3 rounded-full bg-primary/20"
                          />
                        ))}
                      </div>
                    </div>
                    <div className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory hide-scrollbar">
                      {product.images.map((img, i) => (
                        <div
                          key={i}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setSelectedImage({
                              url: img,
                              label: `${product.productName} - Image ${i + 1}`,
                            });
                            setShowImageViewer(true);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              setSelectedImage({
                                url: img,
                                label: `${product.productName} - Image ${i + 1}`,
                              });
                              setShowImageViewer(true);
                            }
                          }}
                          className="shrink-0 w-[180px] h-[120px] sm:w-[240px] sm:h-[160px] rounded-2xl overflow-hidden border border-border/50 bg-muted/10 snap-center relative shadow-sm hover:border-primary/30 transition-all cursor-zoom-in"
                        >
                          <img
                            src={resolveMediaUrl(img)}
                            alt={`${product.productName} ${i + 1}`}
                            className="w-full h-full object-cover transition-transform hover:scale-110 duration-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6">
                  <Card
                    className={cn(
                      "sm:col-span-3 p-6 sm:p-8 border rounded-3xl flex flex-col md:flex-row items-start md:items-center gap-6 shadow-sm",
                      scanStats.isSuspicious
                        ? "bg-amber-500/5 border-amber-500/30"
                        : isBlocked
                          ? "bg-destructive/5 border-destructive/30"
                          : "bg-green-500/5 border-green-500/30",
                    )}
                  >
                    <div
                      className={cn(
                        "h-16 w-16 sm:h-20 sm:w-20 rounded-full flex items-center justify-center shrink-0 shadow-inner",
                        isBlocked
                          ? "bg-destructive/20"
                          : scanStats.isSuspicious
                            ? "bg-amber-500/20"
                            : "bg-green-500/20",
                      )}
                    >
                      {isBlocked ? (
                        <AlertTriangle
                          className="h-8 w-8 sm:h-10 sm:w-10 text-destructive"
                          aria-hidden="true"
                        />
                      ) : scanStats.isSuspicious ? (
                        <AlertTriangle
                          className="h-8 w-8 sm:h-10 sm:w-10 text-amber-600"
                          aria-hidden="true"
                        />
                      ) : (
                        <ShieldCheck
                          className="h-8 w-8 sm:h-10 sm:w-10 text-green-600"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="flex-1 w-full">
                      <div className="mb-2">
                        <span
                          className={cn(
                            "text-[10px] font-black px-2 py-0.5 rounded-full border",
                            isBlocked
                              ? "text-destructive border-destructive/30 bg-destructive/10"
                              : scanStats.isSuspicious
                                ? "text-amber-600 border-amber-500/30 bg-amber-500/10"
                                : "text-green-600 border-green-500/30 bg-green-500/10",
                          )}
                        >
                          {verificationStatus.isRecalled
                            ? "Public Recall"
                            : verificationStatus.isInvalid
                              ? "Security Alert"
                              : verificationStatus.isExpired
                                ? "Expired"
                              : scanStats.isSuspicious
                                ? "Suspicion Alert"
                                : "Authentic Status"}
                        </span>
                      </div>
                      <p className="text-xl sm:text-2xl font-black leading-tight text-foreground">
                        {verificationStatus.isRecalled
                          ? "RECALLED: Batch of medicines flagged unsafe"
                          : verificationStatus.isInvalid
                            ? "Security Warning: Invalid entry"
                            : verificationStatus.isExpired
                              ? "EXPIRED: Do not use this medicine"
                            : scanStats.isSuspicious
                              ? "High scan activity warning"
                              : "Verified secure & authentic"}
                      </p>
                      <p className="text-[10px] sm:text-xs text-muted-foreground mt-2 font-mono break-all opacity-70">
                        Blockchain Hash: {scanStats.blockchainHash}
                      </p>
                    </div>
                    <div className="flex flex-row md:flex-col justify-between items-center bg-background p-4 rounded-3xl border border-border/50 min-w-[120px] shadow-sm">
                      <p className="text-[10px] font-black text-muted-foreground opacity-60">
                        Scans
                      </p>
                      <p
                        className={cn(
                          "text-3xl font-black tabular-nums",
                          scanStats.isSuspicious
                            ? "text-amber-600"
                            : "text-primary",
                        )}
                      >
                        {scanStats.count ?? "–"}
                      </p>
                    </div>
                  </Card>

                  <Card className="p-5 sm:p-6 rounded-[1.5rem] sm:rounded-[2rem] border-border/50 bg-card/50 shadow-sm transition-all hover:bg-card">
                    <p className="text-[10px] font-black text-muted-foreground mb-3 opacity-60">
                      Expiration
                    </p>
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-primary/10 rounded-xl text-primary">
                        <Clock className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <p className="font-black text-base text-foreground">
                        {product?.expiryDate
                          ? new Date(product.expiryDate).toLocaleDateString()
                          : "N/A"}
                      </p>
                    </div>
                  </Card>

                  <Card className="p-5 sm:p-6 rounded-3xl border-border/50 bg-card/50 shadow-sm transition-all hover:bg-card">
                    <p className="text-[10px] font-black text-muted-foreground mb-3 opacity-60">
                      Unit serial
                    </p>
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-primary/10 rounded-xl text-primary">
                        <PackageCheck className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <p className="font-black text-base truncate text-foreground">
                        #{product?.unitNumber}
                      </p>
                    </div>
                  </Card>

                  <Card className="p-5 sm:p-6 rounded-3xl border-border/50 bg-card/50 shadow-sm transition-all hover:bg-card">
                    <p className="text-[10px] font-black text-muted-foreground mb-3 opacity-60">
                      Provenance
                    </p>
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-primary/10 rounded-xl text-primary">
                        <Building2 className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <p className="font-black text-base truncate text-foreground">
                        Blockchain
                      </p>
                    </div>
                  </Card>
                </div>
              </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Hidden processing div for global paste scanning - must be outside <main> so it survives loading state swaps */}
      <div id="qr-global-paste-region" className="hidden" />

      {showLoginDialog && (
        <AlertDialog open={showLoginDialog} onOpenChange={setShowLoginDialog}>
          <AlertDialogContent className="rounded-3xl">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-2xl font-black">
                Account required
              </AlertDialogTitle>
              <AlertDialogDescription className="font-medium">
                Please log in to save medicines to your personalized list and
                receive safety alerts if this batch of medicines is ever
                recalled.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="rounded-full font-bold">
                Continue Browsing
              </AlertDialogCancel>
              <AlertDialogAction
                className="rounded-full bg-primary hover:bg-primary/90 font-bold"
                asChild
              >
                <Link href="/login">Login Now</Link>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      <SaveMedicineDialog
        open={showSaveDialog}
        onOpenChange={setShowSaveDialog}
        product={product}
        qrInput={qrInput}
      />

      <DocumentViewerDialog
        open={showImageViewer}
        onOpenChange={setShowImageViewer}
        document={selectedImage}
      />
    </div>
  );
}

export default function VerifyPage() {
  const { user, isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return <LoadingScreen />;
  }

  const isManufacturer = !!user && user.role !== "customer";
  const navGroups = isManufacturer
    ? MANUFACTURER_NAV_GROUPS
    : CUSTOMER_NAV_GROUPS;

  if (!isAuthenticated) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <VerifyContent />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<LoadingScreen />}>
      <AppShell
        sidebar={<AppSidebar navGroups={navGroups} />}
        mobileSidebar={(props) => (
          <MobileAppSidebar {...props} navGroups={navGroups} />
        )}
      >
        <VerifyContent />
      </AppShell>
    </Suspense>
  );
}
