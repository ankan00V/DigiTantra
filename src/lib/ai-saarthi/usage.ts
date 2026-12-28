// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

import { createHash } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { getMongoDb } from "@/lib/mongodb";

export const AI_SAARTHI_FREE_TIER_DAILY_LIMIT = 7;

const AI_SAARTHI_USAGE_COLLECTION = "ai_saarthi_usage";
const TTL_PADDING_MS = 60 * 60 * 1000;

type UsageDocument = {
  _id: string;
  userHash: string;
  count: number;
  dayKey: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
};

type GlobalUsageState = typeof globalThis & {
  __digitantraAiSaarthiUsageIndexesPromise__?: Promise<void>;
};

const globalForUsage = globalThis as GlobalUsageState;

function toSha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function getUtcDayReset(nowMs: number) {
  const date = new Date(nowMs);
  date.setUTCHours(24, 0, 0, 0);
  return date;
}

function getClientKey(request: NextRequest, userEmail?: string) {
  if (userEmail?.trim()) {
    return `user:${userEmail.trim().toLowerCase()}`;
  }

  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || "unknown";
  const userAgent = request.headers.get("user-agent")?.slice(0, 200) ?? "unknown";
  return `ip:${ip}:${userAgent}`;
}

async function ensureUsageIndexes() {
  if (!globalForUsage.__digitantraAiSaarthiUsageIndexesPromise__) {
    globalForUsage.__digitantraAiSaarthiUsageIndexesPromise__ =
      (async () => {
        const db = await getMongoDb();
        await db
          .collection<UsageDocument>(AI_SAARTHI_USAGE_COLLECTION)
          .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      })();
  }

  await globalForUsage.__digitantraAiSaarthiUsageIndexesPromise__;
}

function applyHeaders(response: NextResponse, count: number, resetAt: Date) {
  response.headers.set("X-AI-Saarthi-Free-Tier-Limit", String(AI_SAARTHI_FREE_TIER_DAILY_LIMIT));
  response.headers.set(
    "X-AI-Saarthi-Free-Tier-Remaining",
    String(Math.max(0, AI_SAARTHI_FREE_TIER_DAILY_LIMIT - count))
  );
  response.headers.set("X-AI-Saarthi-Free-Tier-Reset", String(Math.floor(resetAt.getTime() / 1000)));
  response.headers.set(
    "Retry-After",
    String(Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)))
  );
}

export async function enforceAiSaarthiFreeTier(
  request: NextRequest,
  userEmail?: string
): Promise<{ blockedResponse: NextResponse | null; remaining: number; resetAt: Date }> {
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const dayKey = now.toISOString().slice(0, 10);
  const resetAt = getUtcDayReset(nowMs);
  const clientKey = getClientKey(request, userEmail);
  const userHash = toSha256(clientKey);
  const key = toSha256(`${dayKey}:${clientKey}`);

  try {
    await ensureUsageIndexes();
    const db = await getMongoDb();
    const collection = db.collection<UsageDocument>(AI_SAARTHI_USAGE_COLLECTION);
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
        $setOnInsert: { createdAt: now },
      },
      { upsert: true, returnDocument: "after" }
    );

    const count = document?.count ?? 1;
    const remaining = Math.max(0, AI_SAARTHI_FREE_TIER_DAILY_LIMIT - count);

    if (count > AI_SAARTHI_FREE_TIER_DAILY_LIMIT) {
      const blockedResponse = NextResponse.json(
        {
          error:
            `Free tier limit reached. You have used all ${AI_SAARTHI_FREE_TIER_DAILY_LIMIT} AI Saarthi messages for today. Please try again after midnight UTC.`,
          code: "AI_SAARTHI_FREE_TIER_LIMIT",
          limit: AI_SAARTHI_FREE_TIER_DAILY_LIMIT,
          remaining: 0,
          resetAt: resetAt.toISOString(),
        },
        { status: 429 }
      );
      applyHeaders(blockedResponse, count - 1, resetAt);
      return { blockedResponse, remaining: 0, resetAt };
    }

    return { blockedResponse: null, remaining, resetAt };
  } catch (error) {
    console.error("[ai-saarthi] free tier usage enforcement failed", error);
    return {
      blockedResponse: NextResponse.json(
        {
          error: "Unable to verify your free tier usage right now. Please try again shortly.",
        },
        { status: 503 }
      ),
      remaining: 0,
      resetAt,
    };
  }
}
