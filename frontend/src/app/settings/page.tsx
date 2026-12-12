"use client";

import { useEffect, useState } from "react";
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from "firebase/auth";
import {
  Eye,
  EyeOff,
  LockKeyhole,
  SlidersHorizontal,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { motion } from "framer-motion";

import glass from "@/app/glass.module.css";
import styles from "@/app/workspaceMotion.module.css";
import { useAuth } from "@/components/AuthProvider";
import { AuthenticatedNavBar } from "@/components/AuthenticatedNavBar";
import { clearStudyModels } from "@/components/hooks/study-types";
import { RequireAuth } from "@/components/RequireAuth";
import { getInitials } from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import { getFirebaseAuth, getGoogleProvider } from "@/lib/firebase";
import { getUserPreferences, setUserPreferences, type UserPreferences } from "@/lib/firestore/user-preferences";

const tabs = [
  ["Profile", UserRound],
  ["Study defaults", SlidersHorizontal],
  ["Password", LockKeyhole],
  ["Delete data", Trash2],
] as const;
type Tab = typeof tabs[number][0];
const primary = `${glass.primary} min-h-11 rounded-full px-5 font-semibold`;
const field = "mt-2 h-11 w-full rounded-xl border border-white/15 bg-black/30 px-3 text-white";

function Profile({ user }: { user: User }) {
  const [name, setName] = useState(user.displayName ?? "");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      await updateProfile(user, { displayName: name.trim() || null });
      setName(user.displayName ?? "");
      toast.success("Profile updated");
    } catch {
      toast.error("Couldn’t update your profile. Try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-6">
      <div className="flex items-center gap-4">
        <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-full bg-orange-400/15 text-xl font-semibold text-orange-200">
          {user.photoURL ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="size-full object-cover" alt="" referrerPolicy="no-referrer" src={user.photoURL} />
          ) : getInitials(user.displayName, user.email)}
        </div>
        <div className="min-w-0">
          <p className="truncate font-medium">{user.displayName || "Student"}</p>
          <p className="truncate text-sm text-neutral-400">{user.email}</p>
        </div>
      </div>
      <label className="block text-sm font-medium">Display name
        <input className={field} autoComplete="name" maxLength={100} disabled={saving} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="text-sm">
        <p className="mb-2 font-medium">Sign-in methods</p>
        <p className="text-neutral-400">
          {user.providerData.map(({ providerId }) => providerId === "password" ? "Email and password" : providerId === "google.com" ? "Google" : providerId).join(" · ")}
        </p>
      </div>
      <Button className={primary} disabled={saving || name.trim() === (user.displayName || "")}>{saving ? "Saving…" : "Save changes"}</Button>
    </form>
  );
}

function Preferences({ uid }: { uid: string }) {
  const [prefs, setPrefs] = useState<UserPreferences>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const saved = await getUserPreferences(uid);
        if (active) setPrefs(saved);
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [uid, attempt]);

  async function save() {
    if (!prefs) return;
    setSaving(true);
    try {
      await setUserPreferences(uid, prefs);
      toast.success("Study defaults saved");
    } catch {
      toast.error("Couldn’t save defaults. Try again.");
    } finally {
      setSaving(false);
    }
  }
  if (failed) return <p role="alert">Couldn’t load defaults. <button className="text-orange-300" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Try again</button></p>;
  if (!prefs) return <p role="status">Loading study defaults…</p>;
  return (
    <fieldset className="space-y-6 text-sm" disabled={saving}>
      <p className="text-neutral-400">New plans start with these settings. You can change them for each exam.</p>
      <div className="space-y-2">
        <p className="font-medium">AI provider</p>
        <div className="flex flex-wrap gap-3">
          {(["gemini", "custom"] as const).map((model) => (
            <button key={model} aria-pressed={prefs.defaultModelType === model}
              onClick={() => setPrefs({ ...prefs, defaultModelType: model })}
              className="rounded-xl border border-white/10 px-4 py-3 hover:bg-white/5 aria-pressed:border-orange-400/50 aria-pressed:bg-orange-400/10 aria-pressed:text-orange-300">
              {model === "gemini" ? "Gemini" : "Custom model"}
            </button>
          ))}
        </div>
        {prefs.defaultModelType === "custom" && <p className="text-neutral-400">Enter your provider key when you create the plan.</p>}
      </div>
      <div className="space-y-2">
        <label htmlFor="study-time" className="flex justify-between font-medium">Study time <span className="text-orange-300">{prefs.defaultHoursLeft}h</span></label>
        <input id="study-time" type="range" min={1} max={48} step={1} value={prefs.defaultHoursLeft} className="w-full"
          onChange={(e) => setPrefs({ ...prefs, defaultHoursLeft: Number(e.target.value) })} />
        <div className="flex justify-between text-xs text-neutral-400"><span>1h</span><span>48h</span></div>
      </div>
      <Button className={primary} onClick={() => void save()}>{saving ? "Saving…" : "Save defaults"}</Button>
    </fieldset>
  );
}

function Password({ user }: { user: User }) {
  const [saving, setSaving] = useState(false);
  const [show, setShow] = useState(false);
  async function save(form: HTMLFormElement) {
    if (!user.email) return;
    const fields = new FormData(form);
    const password = String(fields.get("new"));
    if (password !== fields.get("confirm")) return toast.error("Passwords don’t match.");
    setSaving(true);
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, String(fields.get("current"))));
      await updatePassword(user, password);
      form.reset();
      setShow(false);
      toast.success("Password updated");
    } catch {
      toast.error("Couldn’t update the password. Check your current password and try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(e.currentTarget); }} className="space-y-5 text-sm">
      {(["current", "new", "confirm"] as const).map((key, index) => (
        <label key={key} className="block font-medium">{["Current password", "New password", "Confirm new password"][index]}
          <input name={key} className={field} type={show ? "text" : "password"} required minLength={index ? 6 : undefined}
            autoComplete={index ? "new-password" : "current-password"} />
        </label>
      ))}
      <button type="button" className="flex items-center gap-2 text-neutral-300" aria-pressed={show} onClick={() => setShow(!show)}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />} {show ? "Hide" : "Show"} passwords
      </button>
      <Button className={primary} disabled={saving}>{saving ? "Updating…" : "Update password"}</Button>
    </form>
  );
}

function DeleteData({ user, hasPassword }: { user: User; hasPassword: boolean }) {
  const [scope, setScope] = useState<"study" | "account">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove(form: HTMLFormElement) {
    if (!scope || busy) return;
    setBusy(true);
    setError("");
    try {
      if (hasPassword && user.email) {
        const credential = EmailAuthProvider.credential(user.email, String(new FormData(form).get("password")));
        await reauthenticateWithCredential(user, credential);
      } else {
        await reauthenticateWithPopup(user, getGoogleProvider());
      }
      const result = await fetch(`/api/account?scope=${scope}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${await user.getIdToken(true)}` },
      });
      if (!result.ok) {
        const body = await result.json();
        setError(body.error ?? "Deletion could not finish. Please try again.");
        return;
      }
      clearStudyModels();
      try { sessionStorage.removeItem("kalexam:active-strategy-job"); } catch { /* Storage may be blocked. */ }
      if (scope === "account") await signOut(getFirebaseAuth());
      else toast.success("Study data deleted");
      setScope(undefined);
    } catch {
      setError("Couldn’t confirm deletion. Check your sign-in details and connection before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 text-sm">
      <p className="leading-relaxed text-neutral-300">Both options permanently delete your plans, study history, generated answers and uploaded files. Close other study tabs first.</p>
      {(["study", "account"] as const).map((kind) => (
        <div className="space-y-3 rounded-xl border border-red-400/20 p-4" key={kind}>
          <h3 className="text-base font-medium">{kind === "study" ? "Delete study data" : "Delete account"}</h3>
          <p className="text-neutral-400">{kind === "study" ? "Keep your account and study defaults." : "Also remove your sign-in and study defaults."}</p>
          {scope === kind ? (
            <form onSubmit={(e) => { e.preventDefault(); void remove(e.currentTarget); }} className="space-y-4">
              <p className="text-red-300">This cannot be undone. {hasPassword ? "Enter your password to confirm." : "Confirm with Google when prompted."}</p>
              {hasPassword && <input aria-label="Current password" className={field} type="password" name="password" autoComplete="current-password" required />}
              {error && <p role="alert" className="text-red-200">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={() => setScope(undefined)}>Cancel</Button>
                <Button disabled={busy} className="bg-red-600 text-white hover:bg-red-500">{busy ? "Please wait…" : kind === "study" ? "Delete all study data" : "Delete my account"}</Button>
              </div>
            </form>
          ) : <Button disabled={busy} onClick={() => { setScope(kind); setError(""); }} variant="outline" className="text-red-300">
            {kind === "study" ? "Delete study data…" : "Delete account…"}
          </Button>}
        </div>
      ))}
    </div>
  );
}

function Settings({ user }: { user: User }) {
  const [tab, setTab] = useState<Tab>("Profile");
  const password = user.providerData.some(({ providerId }) => providerId === "password");
  return (
    <main className="mx-auto min-h-dvh max-w-6xl px-4 pt-24 pb-16 text-white sm:px-6 md:pt-28 lg:px-8">
      <h1 className="mb-8 text-3xl font-semibold tracking-tight sm:text-4xl">Account settings</h1>
      <div className="grid items-start gap-6 md:grid-cols-[14rem_minmax(0,42rem)] md:gap-10">
        <nav className={`${glass.tabs} ${styles.tabs} grid grid-cols-2 gap-1 md:grid-cols-1`} aria-label="Account settings">
          {tabs.map(([label, Icon]) => (
            <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}
              className="flex min-h-11 items-center gap-2 rounded-full px-3 text-left text-sm font-medium text-neutral-300 hover:bg-white/5">
              {tab === label && <motion.span aria-hidden layoutId="settings-pill" className={styles.pill} />}
              <Icon size={17} /> {label}
            </button>
          ))}
        </nav>
        <section key={tab} className={`${glass.panel} ${styles.panel} min-w-0 p-5 sm:p-8`}>
          <h2 className="mb-6 border-b border-white/10 pb-5 text-xl font-semibold tracking-tight">{tab}</h2>
          {tab === "Profile" && <Profile user={user} />}
          {tab === "Study defaults" && <Preferences uid={user.uid} />}
          {tab === "Password" && (password ? <Password user={user} /> : <p className="text-sm text-neutral-300">You sign in with Google. Manage your password in your Google account.</p>)}
          {tab === "Delete data" && <DeleteData user={user} hasPassword={password} />}
        </section>
      </div>
    </main>
  );
}

export default function SettingsPage(): React.JSX.Element {
  const { user } = useAuth();
  return (
    <RequireAuth redirectTo="/settings">
      <AuthenticatedNavBar />
      {user && <Settings user={user} key={user.uid} />}
    </RequireAuth>
  );
}
