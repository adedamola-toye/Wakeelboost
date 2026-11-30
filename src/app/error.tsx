"use client";
import Link from "next/link";
import { AuthScene } from "@/components/Brand";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const theme = typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark";
  return (
    <AuthScene theme={theme}>
      <h1 className="auth-h1-sm">Something went wrong</h1>
      <p className="lede" role="alert">
        The request could not be completed and no partial changes were saved.{error.digest ? ` Reference: ${error.digest}.` : ""}
      </p>
      <p className="auth-feedback">
        This can also happen if the page is not available to your role, or if you chose a workspace your account does not hold. Go to My Action Queue, or sign in again and choose <strong>Staff / other roles</strong> if your role is not listed.
      </p>
      <div className="auth-form">
        <button className="auth-continue" onClick={() => reset()}>
          Try again <span aria-hidden="true">↗</span>
        </button>
        <p className="auth-feedback">
          <Link href="/queue">Go to My Action Queue</Link>
        </p>
      </div>
    </AuthScene>
  );
}
