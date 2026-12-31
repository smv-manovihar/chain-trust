"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { PasswordSettings } from "@/components/settings/password-settings";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { useAuth } from "@/contexts/auth-context";
import { dashboardPath } from "@/lib/dashboard-path";

export default function ForceChangePasswordPage() {
  const router = useRouter();
  const { user, isLoading } = useAuth();

  useEffect(() => {
    if (!isLoading && !user) router.replace("/login");
  }, [isLoading, user, router]);

  if (!user) return <LoadingScreen />;

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-4">
      <p className="text-sm text-muted-foreground text-center">
        Choose your own password before you continue.
      </p>
      <div className="w-full max-w-xl">
        <PasswordSettings onChanged={() => router.replace(dashboardPath(user.role))} />
      </div>
    </main>
  );
}
