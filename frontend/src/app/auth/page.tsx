"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from "firebase/auth";
import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";

import glass from "@/app/glass.module.css";
import styles from "@/app/workspaceMotion.module.css";
import { useAuth } from "@/components/AuthProvider";
import { KalExamLogo } from "@/components/KalExamLogo";
import { Button } from "@/components/ui/button";
import { authDestination } from "@/lib/authDestination";
import { getFirebaseAuth, getGoogleProvider } from "@/lib/firebase";

const modes = {
  signin: ["Welcome back", "Sign in"],
  signup: ["Create your account", "Create account"],
  reset: ["Reset your password", "Send reset link"],
};
type Mode = keyof typeof modes;

const errors: Record<string, string> = {
  "auth/invalid-credential": "Check your email and password and try again.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/email-already-in-use": "This email is already registered. Sign in instead.",
  "auth/weak-password": "Choose a stronger password with at least six characters.",
  "auth/popup-closed-by-user": "Google sign-in was cancelled.",
  "auth/popup-blocked": "Allow pop-ups to sign in with Google.",
  "auth/network-request-failed": "Check your internet connection and try again.",
};

function AuthForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, loading, unavailable } = useAuth();
  const destination = authDestination(params.get("next"));
  const [mode, setMode] = useState<Mode>(params.get("mode") === "signup" ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (user) router.replace(destination);
  }, [user, router, destination]);

  function changeMode(next: Mode) {
    setMode(next);
    setShow(false);
    setPassword("");
    setSent(false);
    setError("");
  }

  async function submit(google = false) {
    if (busy || user || unavailable || loading) return;
    setBusy(true);
    setError("");
    setSent(false);
    try {
      const auth = getFirebaseAuth();
      if (google) await signInWithPopup(auth, getGoogleProvider());
      else if (mode === "reset") {
        await sendPasswordResetEmail(auth, email.trim());
        setSent(true);
      } else if (mode === "signup") await createUserWithEmailAndPassword(auth, email.trim(), password);
      else await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (caught) {
      const code = caught && typeof caught === "object" && "code" in caught ? String(caught.code) : "";
      if (mode === "reset" && code === "auth/user-not-found") setSent(true);
      else setError(errors[code] ?? "Couldn’t complete that request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }} className={`${glass.glass} ${glass.form} ${styles.auth} mx-auto w-full min-w-0 max-w-[28rem] rounded-[2rem] p-6 sm:p-9`}>
      <h1 key={mode} className="text-3xl font-semibold tracking-tight sm:text-4xl">{modes[mode][0]}</h1>
      <p className="mt-3 mb-7 text-sm leading-relaxed text-white/75">
        {mode === "reset" ? "Enter your account email to request a password reset." : mode === "signup"
          ? "Save your study plans and track your progress." : "Pick up where you left off."}
      </p>
      {(unavailable || error) && <p role="alert" className="mb-4 rounded-xl bg-red-400/10 p-3 text-sm text-red-200">
        {unavailable ? "Sign-in is unavailable. Check the Firebase configuration and reload this page." : error}
      </p>}
      {sent && <p role="status" className="mb-4 text-sm text-orange-300">If this email has an account, check your inbox for the reset link.</p>}
      <fieldset disabled={loading || busy || !!user || unavailable} className="space-y-5">
        {mode !== "reset" && <>
          <Button type="button" onClick={() => void submit(true)} className="h-12 w-full rounded-full bg-white font-semibold text-black hover:bg-neutral-200">
            <svg aria-hidden viewBox="0 0 24 24" fill="currentColor"><path d="M12 10v4h5.6a5.9 5.9 0 0 1-5.6 4 6 6 0 1 1 4.2-10.3L19 4.9A10 10 0 1 0 22 12l-.2-2Z"/></svg>
            Continue with Google
          </Button>
          <div className="flex items-center gap-4 text-xs text-white/75 before:h-px before:flex-1 before:bg-white/10 after:h-px after:flex-1 after:bg-white/10">or use email</div>
        </>}
        <label className="block text-sm font-medium">Email
          <input type="email" required autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setSent(false); }}
            className="mt-2 h-12 w-full rounded-xl border border-white/15 bg-white/5 px-4 font-normal" />
        </label>
        {mode !== "reset" && <div>
          <div className="mb-2 flex justify-between text-sm font-medium">
            <label htmlFor="password">Password</label>
            {mode === "signin" && <button type="button" onClick={() => changeMode("reset")} className="text-orange-300 hover:underline">Forgot password?</button>}
          </div>
          <div className="relative">
            <input id="password" type={show ? "text" : "password"} required minLength={mode === "signup" ? 6 : undefined}
              autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password}
              onChange={(e) => setPassword(e.target.value)} placeholder={mode === "signup" ? "At least 6 characters" : ""}
              className="h-12 w-full rounded-xl border border-white/15 bg-white/5 pr-12 pl-4 text-sm" />
            <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)}
              className="absolute inset-y-0 right-0 grid w-12 place-items-center text-white/75 hover:text-white">
              {show ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
        </div>}
        <Button type="submit" className={`${glass.primary} h-12 w-full rounded-full font-semibold`}>
          {modes[mode][1]} {busy ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
        </Button>
      </fieldset>
      <p className="mt-6 text-center text-sm text-white/75">
        {mode === "signin" ? "New here? " : mode === "signup" ? "Already have an account? " : ""}
        <button type="button" disabled={busy} onClick={() => changeMode(mode === "signin" ? "signup" : "signin")} className="font-medium text-orange-300 hover:underline">
          {mode === "signin" ? "Create an account" : mode === "signup" ? "Sign in" : "Back to sign in"}
        </button>
      </p>
    </form>
  );
}

export default function AuthPage(): React.JSX.Element {
  return (
    <main className={`${glass.scene} flex flex-col px-4 py-6 sm:px-10`}>
      <header className="mx-auto w-full max-w-6xl px-2"><KalExamLogo /></header>
      <div className="grid flex-1 items-center py-12 sm:pb-24">
        <Suspense fallback={<p role="status">Loading sign in…</p>}><AuthForm /></Suspense>
      </div>
    </main>
  );
}
