import type { Metadata } from "next";
import ProductionFeatureSimulator from "@/components/ProductionFeatureSimulator";

export const metadata: Metadata = {
  title: "Full Interactive Demo | SAGA Portal",
  description: "Explore current SAGA features using fictional classes, synthetic grades, and browser-local simulated workflows. No real accounts or school records are changed."
};

export default function DemoPracticePage() {
  return <ProductionFeatureSimulator />;
}
