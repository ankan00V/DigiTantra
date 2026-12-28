// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

import { createHash } from "node:crypto";

import nodemailer from "nodemailer";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { getMongoDb } from "@/lib/mongodb";
import {
  enforceApiRateLimit,
  getJsonMaxBytes,
  isApiPayloadError,
  parseJsonBody,
} from "@/lib/security/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CONTACT_LIMIT = 3;
const CONTACT_WINDOW_MS = 15 * 60 * 1000;
const CONTACT_COLLECTION = "contact_submissions";

type ContactSubmissionDocument = {
  _id: string;
  count: number;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
};

const contactSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(100),
  email: z.string().trim().email("Please enter a valid email.").max(254),
  query: z.string().trim().min(10, "Query must be at least 10 characters.").max(4_000),
}).strict();

function toSha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function getClientIp(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || "unknown";
}

export async function POST(request: NextRequest) {
  const apiLimitResponse = await enforceApiRateLimit(request, {
    routeId: "contact",
  });
  if (apiLimitResponse) {
    return apiLimitResponse;
  }

  let body: z.infer<typeof contactSchema>;
  try {
    body = await parseJsonBody(request, contactSchema, {
      maxBytes: getJsonMaxBytes("default"),
      oversizeMessage: "Contact submission is too large.",
    });
  } catch (error) {
    if (isApiPayloadError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Invalid contact submission." }, { status: 400 });
  }

  const nowMs = Date.now();
  const windowStartMs = Math.floor(nowMs / CONTACT_WINDOW_MS) * CONTACT_WINDOW_MS;
  const resetAt = new Date(windowStartMs + CONTACT_WINDOW_MS);
  const ip = getClientIp(request);
  const fingerprint = `${ip}:${body.email.trim().toLowerCase()}`;
  const key = toSha256(`contact:${fingerprint}:${windowStartMs}`);

  try {
    const db = await getMongoDb();
    const collection =
      db.collection<ContactSubmissionDocument>(CONTACT_COLLECTION);
    await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    const expiresAt = new Date(resetAt.getTime() + 60_000);
    const document = await collection.findOneAndUpdate(
      { _id: key },
      {
        $inc: { count: 1 },
        $set: { expiresAt, updatedAt: new Date(nowMs) },
        $setOnInsert: { createdAt: new Date(nowMs) },
      },
      { upsert: true, returnDocument: "after" }
    );

    const count = Number(document?.count ?? 1);
    if (count > CONTACT_LIMIT) {
      const retryAfter = Math.max(1, Math.ceil((resetAt.getTime() - nowMs) / 1000));
      return NextResponse.json(
        {
          error: "Too many contact submissions. Please wait 15 minutes before trying again.",
          code: "CONTACT_RATE_LIMIT",
          remaining: 0,
          resetAt: resetAt.toISOString(),
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(retryAfter),
            "X-RateLimit-Limit": String(CONTACT_LIMIT),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": String(Math.floor(resetAt.getTime() / 1000)),
          },
        }
      );
    }

    const host = process.env.SMTP_HOST?.trim();
    const portRaw = process.env.SMTP_PORT?.trim();
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASSWORD?.trim();
    const fromEmail = process.env.AUTH_OTP_FROM_EMAIL?.trim();
    const supportEmail = process.env.AUTH_SUPPORT_EMAIL?.trim()
      || fromEmail
      || "digitantra.helpdesk@gmail.com";

    if (!host || !portRaw || !user || !pass || !fromEmail) {
      return NextResponse.json(
        { error: "Contact email is temporarily unavailable. Please email digitantra.helpdesk@gmail.com." },
        { status: 503 }
      );
    }

    const port = Number(portRaw);
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });

    await transporter.sendMail({
      from: `"DigiTantra Contact" <${fromEmail}>`,
      to: supportEmail,
      replyTo: body.email,
      subject: `New DigiTantra contact: ${body.name}`,
      text: `Name: ${body.name}\nEmail: ${body.email}\n\n${body.query}`,
    });

    const response = NextResponse.json({
      message: "Message sent! The DigiTantra team will get back to you soon.",
    });
    response.headers.set("X-RateLimit-Limit", String(CONTACT_LIMIT));
    response.headers.set("X-RateLimit-Remaining", String(Math.max(0, CONTACT_LIMIT - count)));
    response.headers.set("X-RateLimit-Reset", String(Math.floor(resetAt.getTime() / 1000)));
    return response;
  } catch (error) {
    console.error("[contact] submission failed", error);
    return NextResponse.json(
      { error: "We could not send your message right now. Please try again shortly." },
      { status: 500 }
    );
  }
}
