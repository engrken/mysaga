import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { runGoogleDrivePermissionAudit } from "../src/lib/google-drive-audit-core.ts";

function readOption(name, fallback = null) {
  const prefix = name + "=";
  const inline = process.argv.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

function printHelp() {
  process.stdout.write(
    "Read-only Google Drive permission audit\n\n" +
    "Usage:\n" +
    "  node --experimental-strip-types scripts/audit-google-drive-permissions.mjs --school-id <school-id> [--max-files 100]\n\n" +
    "The inventory runs in a PostgreSQL READ ONLY transaction. Drive permission requests are GET only.\n" +
    "OAuth access-token refreshes are memory-only. This CLI writes a detailed JSON report to stdout; keep it private.\n"
  );
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing " + name + " configuration.");
  return value;
}

async function main() {
  if (process.argv.includes("--help")) return printHelp();
  const schoolId = readOption("--school-id");
  if (!schoolId || schoolId.startsWith("--")) {
    printHelp();
    throw new Error("--school-id is required.");
  }
  const maxFiles = Number(readOption("--max-files", "100"));
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 500) {
    throw new Error("--max-files must be an integer from 1 to 500.");
  }

  const connectionString = process.env.DATABASE_URL?.trim() || process.env.MAIN_POSTGRES_PRISMA_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL or MAIN_POSTGRES_PRISMA_URL must be configured.");
  const databaseUrl = new URL(connectionString);
  if (["prefer", "require", "verify-ca"].includes(databaseUrl.searchParams.get("sslmode") || "")) {
    databaseUrl.searchParams.set("sslmode", "verify-full");
  }
  const adapter = new PrismaPg({ connectionString: databaseUrl.toString() });
  const prisma = new PrismaClient({ adapter });
  try {
    const report = await runGoogleDrivePermissionAudit(prisma, schoolId, maxFiles);
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(String(error?.stack || error?.message || error) + "\n");
  process.exitCode = 1;
});
