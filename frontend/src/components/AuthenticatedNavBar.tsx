"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Plus, Settings } from "lucide-react";

import glass from "@/app/glass.module.css";
import { KalExamLogo } from "@/components/KalExamLogo";
import { UserMenu } from "@/components/UserMenu";
import { cn } from "@/lib/utils";

const links = [
  { name: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { name: "New plan", url: "/upload", icon: Plus },
  { name: "Settings", url: "/settings", icon: Settings },
];

export function AuthenticatedNavBar({ hideNavOnMobile }: { hideNavOnMobile?: boolean }): React.JSX.Element {
  const path = usePathname();
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-50 px-2 pt-2 sm:px-6">
      <div className={cn(glass.glass, "pointer-events-auto mx-auto flex h-14 max-w-[68rem] items-center justify-between gap-2 rounded-full pr-3 pl-4 sm:pr-4 sm:pl-6")}>
        <Link href="/dashboard" aria-label="KalExam dashboard"><KalExamLogo linked={false} size="sm" /></Link>
        <nav aria-label="Study" className={cn(glass.tabs, "items-center gap-0.5 sm:gap-2", hideNavOnMobile ? "hidden md:flex" : "flex")}>
          {links.map(({ name, url, icon: Icon }) => (
            <Link key={url} href={url} title={name} aria-label={name} aria-current={path === url ? "page" : undefined}
              className="flex h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-neutral-300 transition-colors hover:bg-white/5 hover:text-white sm:px-4">
              <Icon className="size-4.5" aria-hidden /><span className="hidden sm:inline">{name}</span>
            </Link>
          ))}
        </nav>
        <UserMenu />
      </div>
    </header>
  );
}
