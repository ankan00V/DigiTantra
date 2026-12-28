// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

import { createHash } from "node:crypto";

import { NextResponse } from "next/server";

import { getMongoDb } from "@/lib/mongodb";

export const AI_ENCLAVE_FREE_TIER_DAILY_LIMIT = 7;

const AI_ENCLAVE_USAGE_COLLECTION = "ai_enclave_usage";
const TTL_PADDING_MS = 60 * 60 * 1000;

type AiEnclaveUsageDocument = {
  _id: string;
  userHash: string;
  count: number;
  dayKey: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
};

type GlobalUsageState = typeof globalThis & {
  __digitantraAiEnclaveUsageIndexesPromise__?: Promise<void>;
};

const globalForUsage = globalThis as GlobalUsageState;

function getUtcDay(nowMs: number) {
  const date = new Date(nowMs);
  return date.toISOString().slice(0, 10);
}

function getUtcDayReset(nowMs: number) {
  const date = new Date(nowMs);
  date.setUTCHours(24, 0, 0, 0);
  return date;
}

function toSha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function ensureUsageIndexes() {
  if (!globalForUsage.__digitantraAiEnclaveUsageIndexesPromise__) {
    globalForUsage.__digitantraAiEnclaveUsageIndexesPromise__ =
      (async () => {
        const db = await getMongoDb();
        await db
          .collection<AiEnclaveUsageDocument>(AI_ENCLAVE_USAGE_COLLECTION)
          .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      })();
  }

  await globalForUsage.__digitantraAiEnclaveUsageIndexesPromise__;
}

function applyUsageHeaders(
  response: NextResponse,
  count: number,
  resetAt: Date
) {
  response.headers.set(
    "X-AI-Enclave-Free-Tier-Limit",
    String(AI_ENCLAVE_FREE_TIER_DAILY_LIMIT)
  );
  response.headers.set(
    "X-AI-Enclave-Free-Tier-Remaining",
    String(
      Math.max(
        0,
        AI_ENCLAVE_FREE_TIER_DAILY_LIMIT - count
      )
    )
  );
  response.headers.set(
    "X-AI-Enclave-Free-Tier-Reset",
    String(Math.floor(resetAt.getTime() / 1000))
  );
  response.headers.set(
    "Retry-After",
    String(Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)))
  );
}

export async function enforceAiEnclaveFreeTier(
  userEmail: string
): Promise<{
  blockedResponse: NextResponse | null;
  remaining: number;
  resetAt: Date;
}> {
  const normalizedEmail = userEmail.trim().toLowerCase();
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const dayKey = getUtcDay(nowMs);
  const resetAt = getUtcDayReset(nowMs);
  const userHash = toSha256(normalizedEmail);
  const key = toSha256(`${dayKey}:${normalizedEmail}`);

  try {
    await ensureUsageIndexes();

    const db = await getMongoDb();
    const collection = db.collection<AiEnclaveUsageDocument>(
      AI_ENCLAVE_USAGE_COLLECTION
    );

    const document = await collection.findOneAndUpdate(
      { _id: key },
      {
        $inc: { count: 1 },
        $set: {
          userHash,
          dayKey,
          updatedAt: now,
          expiresAt: new Date(resetAt.getTime() + TTL_PADDING_MS),
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
      }
    );

    const count = document?.count ?? 1;
    const remaining = Math.max(
      0,
      AI_ENCLAVE_FREE_TIER_DAILY_LIMIT - count
    );

    if (count > AI_ENCLAVE_FREE_TIER_DAILY_LIMIT) {
      const blockedResponse = NextResponse.json(
        {
          error:
            `Free tier limit reached. You have used all ${AI_ENCLAVE_FREE_TIER_DAILY_LIMIT} AI Enclave generations for today. Please try again after midnight UTC.`,
          code: "AI_ENCLAVE_FREE_TIER_LIMIT",
          limit: AI_ENCLAVE_FREE_TIER_DAILY_LIMIT,
          remaining: 0,
          resetAt: resetAt.toISOString(),
        },
        { status: 429 }
      );
      applyUsageHeaders(blockedResponse, count - 1, resetAt);
      return { blockedResponse, remaining: 0, resetAt };
    }

    return { blockedResponse: null, remaining, resetAt };
  } catch (error) {
    console.error("[ai-enclave] free tier usage enforcement failed", error);

    return {
      blockedResponse: NextResponse.json(
        {
          error:
            "Unable to verify your free tier usage right now. Please try again shortly.",
        },
        { status: 503 }
      ),
      remaining: 0,
      resetAt,
    };
  }
}
