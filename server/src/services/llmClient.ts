import type { AppConfig } from '../config.js';

export interface LlmCompletionOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

export type ActiveLlmProvider = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'deterministic';

export class LlmClient {
  private readonly config: AppConfig;
  public readonly activeProvider: ActiveLlmProvider;

  constructor(config: AppConfig) {
    this.config = config;
    this.activeProvider = this.resolveProvider();
  }

  private resolveProvider(): ActiveLlmProvider {
    if (this.config.llmProvider === 'deterministic') return 'deterministic';
    if (this.config.llmProvider === 'gemini' && this.config.geminiApiKey) return 'gemini';
    if (this.config.llmProvider === 'groq' && this.config.groqApiKey) return 'groq';
    if (this.config.llmProvider === 'openrouter' && this.config.openrouterApiKey) return 'openrouter';
    if (this.config.llmProvider === 'openai' && this.config.openaiApiKey) return 'openai';

    if (this.config.llmProvider === 'auto') {
      if (this.config.geminiApiKey) return 'gemini';
      if (this.config.groqApiKey) return 'groq';
      if (this.config.openrouterApiKey) return 'openrouter';
      if (this.config.openaiApiKey) return 'openai';
    }
    return 'deterministic';
  }

  async complete(opts: LlmCompletionOptions): Promise<string | null> {
    if (this.activeProvider === 'deterministic') return null;

    try {
      if (this.activeProvider === 'gemini') {
        return await this.callGemini(opts);
      }
      return await this.callOpenAICompatible(this.activeProvider, opts);
    } catch {
      return null;
    }
  }

  private async callGemini(opts: LlmCompletionOptions): Promise<string | null> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.config.geminiModel
    )}:generateContent?key=${encodeURIComponent(this.config.geminiApiKey)}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(this.config.llmTimeoutMs),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: opts.system }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: opts.user }],
          },
        ],
        generationConfig: {
          temperature: opts.temperature ?? 0.2,
          maxOutputTokens: opts.maxTokens ?? 220,
          ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text || null;
  }

  private async callOpenAICompatible(
    provider: 'groq' | 'openrouter' | 'openai',
    opts: LlmCompletionOptions
  ): Promise<string | null> {
    const endpoint =
      provider === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : provider === 'openrouter'
          ? 'https://openrouter.ai/api/v1/chat/completions'
          : 'https://api.openai.com/v1/chat/completions';

    const apiKey =
      provider === 'groq'
        ? this.config.groqApiKey
        : provider === 'openrouter'
          ? this.config.openrouterApiKey
          : this.config.openaiApiKey;

    const model =
      provider === 'groq'
        ? this.config.groqModel
        : provider === 'openrouter'
          ? this.config.openrouterModel
          : this.config.openaiModel;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(this.config.llmTimeoutMs),
      body: JSON.stringify({
        model,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? 220,
        ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user },
        ],
      }),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text || null;
  }
}
