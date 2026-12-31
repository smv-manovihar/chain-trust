"use client";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CheckCircle2, Shield } from "lucide-react";
import { FcGoogle } from "react-icons/fc";
import { useAuth } from "@/contexts/auth-context";

interface GoogleConnectionProps {
  redirectPath: string;
  isLoading?: boolean;
}

export function GoogleConnection({
  redirectPath,
  isLoading,
}: GoogleConnectionProps) {
  const { user, googleLogin } = useAuth();

  if (!user) return null;

  const isConnected = !!user.providerId || user.provider === "google";

  return (
    <Card className="border border-border bg-muted/20">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-primary" />
          <CardTitle className="text-base font-black">
            Account Linking
          </CardTitle>
        </div>
        <CardDescription>
          Connect your Google account for faster, more secure access.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 border rounded-2xl bg-background/50 gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="shrink-0 p-2 bg-white dark:bg-zinc-800 rounded-full border border-border shadow-sm">
              <svg className="h-5 w-5" viewBox="0 0 24 24">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-1 .67-2.28 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <p className="font-bold text-sm">Google Account</p>
              <p className="text-xs text-muted-foreground truncate max-w-[200px] sm:max-w-none">
                {isConnected
                  ? `Connected as ${user.email}`
                  : "Enable one-click login"}
              </p>
            </div>
          </div>
          {isConnected ? (
            <Button
              variant="outline"
              disabled
              className="rounded-full h-10 px-5 gap-2 font-black text-[10px] bg-success/5 border-success/20 text-success disabled:opacity-100 w-full sm:w-auto"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Linked
            </Button>
          ) : (
            <Button
              variant="outline"
              className="rounded-full h-10 px-5 gap-2 font-bold text-[10px] shadow-sm hover:shadow-md transition-all active:scale-95 w-full sm:w-auto"
              onClick={() => googleLogin(redirectPath)}
              disabled={isLoading}
            >
              <FcGoogle className="h-4 w-4" />
              Link Account
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
