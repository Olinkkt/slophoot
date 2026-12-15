import type { Metadata } from "next";
import type { ReactNode } from "react";
import { HostGate } from "@/components/host-gate";

export const metadata: Metadata = {
  title: "Quiz editor",
};

export default function EditorLayout({ children }: { children: ReactNode }) {
  return <HostGate>{children}</HostGate>;
}
