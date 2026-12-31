"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Monitor, MonitorSmartphone, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { getDevices, logoutDevice, type DeviceSession } from "@/api/auth.api";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const isPhone = (name: string) => /iphone|ipad|android/i.test(name);

/** Where the account is signed in, with a way to sign out one device. */
export function DeviceSessions() {
  const [devices, setDevices] = useState<DeviceSession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [signingOut, setSigningOut] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setFailed(false);
    try {
      setDevices(await getDevices(signal));
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const handleSignOut = async (device: DeviceSession) => {
    setSigningOut(device.id);
    try {
      await logoutDevice(device.id);
      setDevices((prev) => prev?.filter((d) => d.id !== device.id) ?? null);
      toast.success(`${device.deviceName} signed out`);
    } catch (error: any) {
      if (error?.response?.status === 404) {
        // Already signed out elsewhere
        await load();
      } else {
        toast.error("Could not sign out this device. Try again.");
      }
    } finally {
      setSigningOut(null);
    }
  };

  // This device first, then the most recently used
  const sorted = devices
    ? [...devices].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))
    : [];

  return (
    <Card className="border border-border bg-muted/20">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <MonitorSmartphone className="h-5 w-5 text-primary" />
          <CardTitle className="text-base font-black">
            Signed-in devices
          </CardTitle>
        </div>
        <CardDescription>
          Sign out any device you don&apos;t recognise or no longer use.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 p-4 sm:p-6">
        {failed ? (
          <div className="flex items-center justify-between gap-4 rounded-2xl border bg-background/50 p-4">
            <p className="text-sm text-muted-foreground">
              Your devices could not be loaded.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => load()}
            >
              Try again
            </Button>
          </div>
        ) : !devices ? (
          <>
            <Skeleton className="h-[74px] rounded-2xl" />
            <Skeleton className="h-[74px] rounded-2xl" />
          </>
        ) : (
          sorted.map((device) => {
            const Icon = isPhone(device.deviceName) ? Smartphone : Monitor;
            return (
              <div
                key={device.id}
                className="flex items-center gap-4 rounded-2xl border bg-background/50 p-4"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">
                    {device.deviceName}
                    {device.browser && ` · ${device.browser}`}
                  </p>
                  <p className="break-words text-xs text-muted-foreground sm:truncate">
                    {device.isCurrent
                      ? "Active now"
                      : `Last active ${formatDistanceToNow(new Date(device.lastUsed), { addSuffix: true })}`}
                    {device.ipAddress && ` · ${device.ipAddress}`}
                  </p>
                </div>
                {device.isCurrent ? (
                  <span className="shrink-0 rounded-full bg-success/10 px-3 py-1 text-xs font-semibold text-success">
                    This device
                  </span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 rounded-full px-4 text-xs font-semibold"
                    disabled={signingOut !== null}
                    onClick={() => handleSignOut(device)}
                    aria-label={`Sign out ${device.deviceName}`}
                  >
                    {signingOut === device.id && (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    )}
                    Sign out
                  </Button>
                )}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
