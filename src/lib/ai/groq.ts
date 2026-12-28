// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

import OpenAI from 'openai';

export type GroqModelProfile = 'fast' | 'complex';

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const MODEL_CATALOG_TTL_MS = 5 * 60 * 1000;

const MODEL_PREFERENCES: Record<GroqModelProfile, string[]> = {
  fast: ['openai/gpt-oss-20b', 'llama-3.1-8b-instant'],
  complex: [
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
    'llama-3.1-8b-instant',
  ],
};

let modelCatalogCache:
  | { expiresAt: number; modelIds: ReadonlySet<string> }
  | undefined;
let modelCatalogRequest: Promise<ReadonlySet<string>> | undefined;

export async function getGroqRuntime(profile: GroqModelProfile) {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Missing GROQ_API_KEY');
  }

  const client = new OpenAI({
    apiKey,
    baseURL: GROQ_BASE_URL,
    timeout: 15000,
  });

  const cachedCatalog = modelCatalogCache;
  let modelIds = cachedCatalog?.modelIds;
  if (!modelIds || !cachedCatalog || cachedCatalog.expiresAt <= Date.now()) {
    if (!modelCatalogRequest) {
      modelCatalogRequest = client.models
        .list()
        .then((response) => new Set(response.data.map((model) => model.id)));
    }

    const request = modelCatalogRequest;
    try {
      modelIds = await request;
      modelCatalogCache = {
        expiresAt: Date.now() + MODEL_CATALOG_TTL_MS,
        modelIds,
      };
    } finally {
      if (modelCatalogRequest === request) {
        modelCatalogRequest = undefined;
      }
    }
  }

  const model = MODEL_PREFERENCES[profile].find((candidate) =>
    modelIds.has(candidate)
  );
  if (!model) {
    throw new Error(`No compatible Groq chat model is available for ${profile} requests`);
  }

  return {
    apiKey,
    baseURL: GROQ_BASE_URL,
    model,
  };
}
