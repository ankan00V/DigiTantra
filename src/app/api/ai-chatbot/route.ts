// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  aiChatbotAssistance,
} from "@/ai/flows/ai-chatbot-assistance";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getEmailAuthUserFromToken } from "@/lib/email-auth/server";
import { EMAIL_AUTH_SESSION_COOKIE_NAME } from "@/lib/email-auth/shared";
import {
  AI_SAARTHI_FREE_TIER_DAILY_LIMIT,
  enforceAiSaarthiFreeTier,
} from "@/lib/ai-saarthi/usage";
import {
  enforceApiRateLimit,
  getJsonMaxBytes,
  isApiPayloadError,
  parseJsonBody,
} from "@/lib/security/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const aiChatbotRequestSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, "Query is required.")
    .max(2_000, "Query is too long."),
  pageContext: z
    .string()
    .trim()
    .max(120, "Page context is too long.")
    .optional(),
}).strict();

export async function POST(request: NextRequest) {
  const blockedResponse = await enforceApiRateLimit(request, {
    routeId: "ai-chatbot",
  });

  if (blockedResponse) {
    return blockedResponse;
  }

  try {
    const body = await parseJsonBody(request, aiChatbotRequestSchema, {
      maxBytes: getJsonMaxBytes("default"),
      oversizeMessage: "Chat request payload is too large.",
    });
    const [oauthSession, emailSession] = await Promise.all([
      getServerSession(authOptions),
      getEmailAuthUserFromToken(
        request.cookies.get(EMAIL_AUTH_SESSION_COOKIE_NAME)?.value ?? null
      ),
    ]);
    const userEmail =
      emailSession?.email?.trim()
      || oauthSession?.user?.email?.trim()
      || undefined;
    const usage = await enforceAiSaarthiFreeTier(request, userEmail);
    if (usage.blockedResponse) {
      return usage.blockedResponse;
    }

    const response = await aiChatbotAssistance(body);
    const result = NextResponse.json(response);
    result.headers.set(
      "X-AI-Saarthi-Free-Tier-Limit",
      String(AI_SAARTHI_FREE_TIER_DAILY_LIMIT)
    );
    result.headers.set("X-AI-Saarthi-Free-Tier-Remaining", String(usage.remaining));
    result.headers.set(
      "X-AI-Saarthi-Free-Tier-Reset",
      String(Math.floor(usage.resetAt.getTime() / 1000))
    );
    return result;
  } catch (error) {
    if (isApiPayloadError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    console.error("ai-chatbot request failed", error);

    return NextResponse.json(
      {
        error: "Unable to generate chatbot response.",
      },
      { status: 500 }
    );
  }
}
