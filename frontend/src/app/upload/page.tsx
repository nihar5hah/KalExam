"use client";

import styles from "@/app/workspaceMotion.module.css";
import { AuthenticatedNavBar } from "@/components/AuthenticatedNavBar";
import { useAuth } from "@/components/AuthProvider";
import { RequireAuth } from "@/components/RequireAuth";
import { UploadForm } from "@/components/UploadForm";

export default function UploadPage(): React.JSX.Element {
  const { user } = useAuth();
  return (
    <RequireAuth redirectTo="/upload">
      <AuthenticatedNavBar />
      <main className={`${styles.upload} mx-auto min-h-screen w-full max-w-6xl px-4 pt-24 pb-16 text-white sm:px-6 md:pt-28 lg:px-8`}>
        <UploadForm key={user?.uid} />
      </main>
    </RequireAuth>
  );
}
