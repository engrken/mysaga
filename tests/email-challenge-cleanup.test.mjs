import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  EMAIL_CHALLENGE_CLEANUP_BATCH_SIZE as SIZE,
  EMAIL_CHALLENGE_CLEANUP_MAX_BATCHES as MAX,
  pruneExpiredEmailChallenges
} from "../src/lib/email-challenge-cleanup.ts";

const NOW = new Date("2027-01-02T00:00:00.000Z");

function fakeStore(rows) {
  const store = { rows: [...rows], transactions: 0 };
  const expired = (row, where) => row.expiresAt < where.expiresAt.lt;
  store.run = async operation => {
    store.transactions += 1;
    return operation({ emailVerificationChallenge: {
      findMany: async ({ where, take }) => store.rows.filter(row => expired(row, where)).slice(0, take),
      deleteMany: async ({ where }) => {
        const ids = new Set(where.id.in);
        const before = store.rows.length;
        store.rows = store.rows.filter(row => !(ids.has(row.id) && expired(row, where)));
        return { count: before - store.rows.length };
      }
    } });
  };
  return store;
}

const row = (id, hoursAgo) => ({ id, expiresAt: new Date(NOW.getTime() - hoursAgo * 3_600_000) });

test("removes only challenges expired for more than the retention window", async () => {
  const store = fakeStore([row("old", 25), row("recent", 23), row("live", -1)]);
  assert.deepEqual(await pruneExpiredEmailChallenges(store.run, NOW), { deleted: 1, moreRemaining: false });
  assert.deepEqual(store.rows.map(item => item.id), ["recent", "live"]);
});

test("stops at the batch ceiling and reports remaining work", async () => {
  const store = fakeStore(Array.from({ length: SIZE * MAX + 1 }, (_, index) => row("r" + index, 48)));
  assert.deepEqual(await pruneExpiredEmailChallenges(store.run, NOW), { deleted: SIZE * MAX, moreRemaining: true });
  assert.equal(store.transactions, MAX);
  assert.equal(store.rows.length, 1);
});

test("cron route authenticates before touching the database and is scheduled", () => {
  const route = readFileSync(new URL("../src/app/api/cron/email-challenge-cleanup/route.ts", import.meta.url), "utf8");
  const handler = route.slice(route.indexOf("export async function GET"));
  assert.ok(handler.indexOf("authorized(request)") < handler.indexOf("pruneExpiredEmailChallenges("));
  assert.match(route, /timingSafeEqual/);
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.ok(config.crons.some(cron => cron.path === "/api/cron/email-challenge-cleanup"));
});
