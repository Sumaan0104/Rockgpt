import type { Metadata } from "next";
import AdminDashboardClient from "./AdminDashboardClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Owner Admin — Registered Users",
  description: "Private owner analytics dashboard for RockGPT.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function AdminUsersPage() {
  return <AdminDashboardClient />;
}
