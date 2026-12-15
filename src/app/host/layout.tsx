import type { Metadata } from "next";
import type { ReactNode } from "react";
import { HostGate } from "@/components/host-gate";

export const metadata: Metadata = {
  title: "Host",
};

export default function HostLayout({ children }: { children: ReactNode }) {
  return <HostGate>{children}</HostGate>;
}
