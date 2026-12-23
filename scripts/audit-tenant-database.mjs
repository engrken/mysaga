import { PrismaClient } from "../src/generated/prisma/client.ts";
import { PrismaPg } from "@prisma/adapter-pg";
import { collectTenantPosture } from "./tenant-db-posture-core.mjs";

async function main() {
  if (!process.argv.includes("--confirm-read-only")) {
    throw new Error("Refusing to run without --confirm-read-only.");
  }

  const configuredUrl = process.env.DATABASE_URL ?? process.env.MAIN_POSTGRES_PRISMA_URL;
  if (!configuredUrl) {
    throw new Error("Set DATABASE_URL to the restricted runtime credential before running this audit.");
  }

  const url = new URL(configuredUrl);
  if (["prefer", "require", "verify-ca"].includes(url.searchParams.get("sslmode") || "")) {
    url.searchParams.set("sslmode", "verify-full");
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url.toString() })
  });

  try {
    const report = await prisma.$transaction(async transaction => {
      // Must be the first statement in this transaction; all following queries are catalog SELECTs.
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return collectTenantPosture(transaction);
    }, { maxWait: 10000, timeout: 30000 });

    console.log(JSON.stringify({
      auditMode: "READ_ONLY",
      generatedAt: new Date().toISOString(),
      note: "Direct tenant-key columns are candidates only. Child-table ownership must be mapped through relations before RLS policy design.",
      ...report
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error("[tenant-db-posture] audit failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
