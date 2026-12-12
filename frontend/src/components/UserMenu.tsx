"use client";

import Link from "next/link";
import { useState } from "react";
import { signOut } from "firebase/auth";
import { LayoutDashboard, LogOut, Settings } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { toast } from "sonner";

import { useAuth } from "@/components/AuthProvider";
import { getFirebaseAuth } from "@/lib/firebase";

export function getInitials(name?: string | null, email?: string | null): string {
  return name?.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
    || email?.[0]?.toUpperCase() || "?";
}

const item = "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-neutral-200 outline-hidden data-[highlighted]:bg-white/10";

export function UserMenu(): React.JSX.Element | null {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOut(getFirebaseAuth());
    } catch {
      toast.error("Couldn’t sign out. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger disabled={busy} aria-label="Account menu"
        className="grid size-9 place-items-center overflow-hidden rounded-full bg-orange-400/15 text-sm font-semibold text-orange-200 ring-1 ring-orange-400/30 hover:ring-orange-400">
        {user.photoURL ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.photoURL} referrerPolicy="no-referrer" alt="" className="size-full object-cover" />
        ) : getInitials(user.displayName, user.email)}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={12} collisionPadding={12}
          className="z-[70] w-60 rounded-2xl border border-white/10 bg-[#181818] p-1.5 shadow-2xl">
          <DropdownMenu.Label className="px-3 py-2">
            <span className="block truncate text-sm font-medium text-white">{user.displayName || "Account"}</span>
            <span className="block truncate text-xs text-neutral-400">{user.email}</span>
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="my-1 h-px bg-white/10" />
          <DropdownMenu.Item asChild><Link href="/dashboard" className={item}><LayoutDashboard size={16} /> Dashboard</Link></DropdownMenu.Item>
          <DropdownMenu.Item asChild><Link href="/settings" className={item}><Settings size={16} /> Settings</Link></DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => void handleSignOut()}><LogOut size={16} /> Sign out</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
