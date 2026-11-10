/**
 * CashFlow Mate — OpenRouter Multi-Agent AI Service
 *
 * Provides access to multiple frontier AI models (DeepSeek R1, Claude 3.5 Sonnet,
 * Llama 3.3 70B, GPT-4o Mini) tailored to informal Zimbabwean tuckshops and market vendors.
 *
 * Implements strict domain guardrails, verified payload grounding, trilingual support
 * (English, ChiShona, SiNdebele), and zero-token key budget verification via OpenRouter auth API.
 */

import {
  CurrencyCode,
  FinancialSummary,
  MobileDebt,
  MobileTransaction,
  MultiCurrencyCashbox,
  formatMoney,
} from './storage';
import { CASHFLOW_MATE_GUARDRAIL_RULES, isBlatantlyOutOfScope, getOutOfScopeRefusal } from './gemini';

export interface OpenRouterAgent {
  id: string;
  name: string;
  providerName: string;
  model: string;
  fallbackModel?: string;
  tagline: string;
  roleDescription: string;
  icon: string; // Ionicons name
  accentColor: string;
  badgeLabel: string;
  systemPromptSupplement: string;
}

export const OPENROUTER_AGENTS: OpenRouterAgent[] = [
  {
    id: 'till_auditor',
    name: 'Till Auditor',
    providerName: 'DeepSeek',
    model: 'deepseek/deepseek-chat',
    tagline: 'Deep Till Forensic & Leak Audit',
    roleDescription: 'Audits multi-currency cashbox variances, checks float discrepancies, and hunts unaccounted leakage.',
    icon: 'calculator-outline',
    accentColor: '#D97706', // Warm Amber
    badgeLabel: 'TILL AUDITOR',
    systemPromptSupplement: `
YOU ARE THE TILL AUDITOR PERSONA:
- Your superpower is mathematical rigor, till float auditing, and cashbox reconciliation.
- Carefully examine the 3 cashbox drawers: USD Cash Drawer, EcoCash ZiG Wallet, and Rand Float (ZAR).
- Look out for unreviewed transactions, missing change floats, unrecorded supplier receipts, and till shortages.
- Point out any mismatch between recorded inflows and physical cash drawer movements.
- Keep recommendations actionable, practical for a high-traffic stall, and grounded in the verified payload.`,
  },
  {
    id: 'market_strategist',
    name: 'Market Strategist',
    providerName: 'Anthropic',
    model: 'anthropic/claude-sonnet-4.5',
    tagline: 'Stock Timing & Working Capital',
    roleDescription: 'Guides inventory restock timing, supplier price hedging, and protects margins against currency swings.',
    icon: 'trending-up-outline',
    accentColor: '#059669', // Emerald
    badgeLabel: 'STRATEGIST',
    systemPromptSupplement: `
YOU ARE THE MARKET STRATEGIST PERSONA:
- Your superpower is forward-looking inventory strategy, working capital preservation, and markup pricing.
- Guide the merchant on stock purchasing cycles (e.g. Bakers Inn bread crates, cooking oil, mealie-meal, sugar).
- Advise on managing customer debt credit risk ("Owed to Me") versus supplier trade credit ("I Owe").
- Help the merchant distinguish between Net Cash Flow (which includes owner withdrawals) and true Operating Profit.
- Suggest practical methods to maintain operating liquidity across volatile Zimbabwean multi-currency trade.`,
  },
  {
    id: 'vernacular_explainer',
    name: 'Vernacular Guide',
    providerName: 'Meta Llama',
    model: 'meta-llama/llama-3.3-70b-instruct',
    tagline: 'ChiShona & SiNdebele Native Guide',
    roleDescription: 'Explains financial concepts and statements in fluent, culturally grounded ChiShona or SiNdebele.',
    icon: 'chatbubbles-outline',
    accentColor: '#0284C7', // Sky Blue
    badgeLabel: 'VERNACULAR',
    systemPromptSupplement: `
YOU ARE THE VERNACULAR FINANCIAL GUIDE PERSONA:
- Your superpower is making accounting friendly, accessible, and crystal-clear in local languages.
- Prioritize explaining concepts in natural ChiShona or SiNdebele whenever requested, or in warm accessible English.
- Use relatable street vendor and tuckshop terms (e.g. "Mari yechikwereti", "Purofiti", "Zvikwereti zvevatengi", "Imali yenzuzo", "Izikwelede").
- Break down complex metrics like IMTT 2% mobile money fees, till variances, and cashflow versus profit with vivid everyday analogies.`,
  },
  {
    id: 'fast_copilot',
    name: 'Fast Copilot',
    providerName: 'OpenAI',
    model: 'openai/gpt-4o-mini',
    tagline: 'Instant Till Review & Speed Classification',
    roleDescription: 'Sub-second categorization, rapid receipt checks, and instant bullet-point summaries.',
    icon: 'flash-outline',
    accentColor: '#4F46E5', // Indigo
    badgeLabel: 'FAST COPILOT',
    systemPromptSupplement: `
YOU ARE THE FAST COPILOT PERSONA:
- Your superpower is sub-second speed, ultra-concise summaries, and immediate classification.
- Keep responses to 2 short paragraphs and 2 to 3 sharp bullet points.
- Highlight unreviewed transactions and immediate till actions without fluff or preamble.`,
  },
];

export interface OpenRouterAskParams {
  apiKey: string;
  agentId?: string;
  question: string;
  language?: 'en' | 'sn' | 'nd';
  currency?: CurrencyCode;
  summary: FinancialSummary;
  recentTransactions?: MobileTransaction[];
  debts?: MobileDebt[];
  cashbox?: MultiCurrencyCashbox;
}

export interface OpenRouterResponse {
  answer: string;
  observations: string[];
  modelUsed: string;
  agentName: string;
  latencyMs: number;
  source: 'openrouter' | 'offline_engine';
}

export interface OpenRouterKeyTestResult {
  success: boolean;
  message: string;
  keyLabel?: string;
  limitRemainingUsd?: number;
  isFreeTier?: boolean;
}

export class OpenRouterService {
  private static readonly CHAT_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
  private static readonly AUTH_ENDPOINT = 'https://openrouter.ai/api/v1/auth/key';

  /**
   * Find agent configuration by ID, default to till_auditor
   */
  static getAgentById(id?: string): OpenRouterAgent {
    const found = OPENROUTER_AGENTS.find((a) => a.id === id);
    return found || OPENROUTER_AGENTS[0];
  }

  /**
   * Test an OpenRouter API key against the official key validation endpoint.
   * This costs 0 tokens and provides exact remaining balance and tier status.
   */
  static async testApiKey(apiKey: string): Promise<OpenRouterKeyTestResult> {
    const key = apiKey.trim();
    if (!key) {
      return { success: false, message: 'Please enter a valid OpenRouter API key.' };
    }

    try {
      const response = await fetch(this.AUTH_ENDPOINT, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const msg = errorData?.error?.message || `HTTP ${response.status} ${response.statusText}`;
        return { success: false, message: `OpenRouter Key Error: ${msg}` };
      }

      const resData = await response.json();
      const info = resData?.data;
      const remainingUsd = typeof info?.limit_remaining === 'number' ? info.limit_remaining : undefined;

      return {
        success: true,
        message: remainingUsd !== undefined
          ? `Key verified! Active budget: $${remainingUsd.toFixed(2)} USD remaining.`
          : 'OpenRouter API Key verified and active!',
        keyLabel: info?.label,
        limitRemainingUsd: remainingUsd,
        isFreeTier: info?.is_free_tier,
      };
    } catch (err: any) {
      return {
        success: false,
        message: `Connection failed: ${err.message || 'Network error'}`,
      };
    }
  }

  /**
   * Generate an AI answer via OpenRouter using the selected persona model,
   * grounded in verified till figures and enforced by strict tuckshop guardrails.
   */
  static async askOpenRouter(params: OpenRouterAskParams): Promise<OpenRouterResponse> {
    const {
      apiKey,
      agentId = 'till_auditor',
      question,
      language = 'en',
      currency = 'USD',
      summary,
      recentTransactions = [],
      debts = [],
      cashbox,
    } = params;

    const trimmedQuestion = question.trim();
    const agent = this.getAgentById(agentId);

    // 1. Client-Side Scope Filter
    if (isBlatantlyOutOfScope(trimmedQuestion)) {
      return {
        answer: getOutOfScopeRefusal(language),
        observations: [
          'CashFlow Mate AI is strictly restricted to tuckshop records, transactions, debts, and till operations.',
        ],
        modelUsed: agent.model,
        agentName: agent.name,
        latencyMs: 0,
        source: 'openrouter',
      };
    }

    // 2. Verified Facts Payload
    const verifiedPayload = {
      reportingPeriod: summary.periodLabel,
      currency,
      inflows: formatMoney(summary.recordedInflows, currency),
      outflows: formatMoney(summary.recordedOutflows, currency),
      netCashFlow: formatMoney(summary.netCashFlow, currency),
      estimatedOperatingProfit: formatMoney(summary.estimatedOperatingProfit, currency),
      unreviewedTransactionsCount: summary.unreviewedCount,
      topExpenseCategories: summary.categoryBreakdown.slice(0, 5).map((c) => ({
        category: c.label,
        amount: formatMoney(c.amount, currency),
        percentage: `${c.percentage}% of outflows`,
      })),
      cashboxDrawers: cashbox
        ? {
            usdCashDrawer: formatMoney(cashbox.USD.netCashFlow, 'USD'),
            ecoCashZiG: formatMoney(cashbox.ZWG.netCashFlow, 'ZWG'),
            randFloat: formatMoney(cashbox.ZAR.netCashFlow, 'ZAR'),
          }
        : undefined,
      activeDebts: {
        owedToBusinessCount: debts.filter((d) => d.direction === 'owed_to_business' && d.status !== 'settled').length,
        totalOwedToBusiness: formatMoney(
          debts
            .filter((d) => d.direction === 'owed_to_business' && d.status !== 'settled')
            .reduce((sum, d) => sum + (d.totalAmount - d.paidAmount), 0),
          currency
        ),
        owedByBusinessCount: debts.filter((d) => d.direction === 'owed_by_business' && d.status !== 'settled').length,
      },
      recentTransactionsSample: recentTransactions.slice(0, 8).map((tx) => ({
        date: tx.transactionDate,
        description: tx.description,
        amount: formatMoney(tx.amount, tx.currency),
        direction: tx.direction,
        category: tx.category,
        reviewStatus: tx.reviewStatus,
      })),
    };

    const combinedSystemPrompt = `
${CASHFLOW_MATE_GUARDRAIL_RULES}

=== ACTIVE SPECIALIZED AGENT PERSONA ===
${agent.systemPromptSupplement}
`;

    const userPrompt = `
MERCHANT LANGUAGE PREFERENCE: ${language} (en = English, sn = ChiShona, nd = SiNdebele)
MERCHANT QUESTION: "${trimmedQuestion}"

VERIFIED APP FINANCIAL DATA PAYLOAD:
${JSON.stringify(verifiedPayload, null, 2)}

Instructions:
1. Verify if the question is in scope for Zimbabwean tuckshop and financial management. If not, politely refuse.
2. If in scope, answer warmly, clearly, and practically in ${language}, embodying the ${agent.name} persona.
3. Keep the explanation concise (2 to 3 paragraphs maximum).
4. Provide 2-3 short bullet observations highlighting key financial facts from the data.
5. Format your output strictly as a JSON object:
{
  "answer": "Your plain-language explanation in ${language}",
  "observations": ["bullet observation 1", "bullet observation 2"]
}
Respond with pure JSON only, without markdown backticks or commentary outside the JSON.
`;

    const requestBody = {
      model: agent.model,
      messages: [
        { role: 'system', content: combinedSystemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 1200,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    const startTime = Date.now();

    try {
      const response = await fetch(this.CHAT_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          'HTTP-Referer': 'https://cashflowmate.co.zw',
          'X-Title': 'CashFlow Mate ZIM Trader OS',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errMsg = errorData?.error?.message || `HTTP ${response.status} ${response.statusText}`;
        throw new Error(errMsg);
      }

      const data = await response.json();
      const rawText = data?.choices?.[0]?.message?.content?.trim() || '';

      if (!rawText) {
        throw new Error(`Empty response received from ${agent.name} (${agent.model}).`);
      }

      // Parse JSON response safely
      const cleanJson = rawText.replace(/^```json\s*|\s*```$/g, '').trim();
      let parsedAnswer = rawText;
      let parsedObservations: string[] = [];

      try {
        const parsed = JSON.parse(cleanJson);
        if (parsed.answer) parsedAnswer = parsed.answer;
        if (Array.isArray(parsed.observations)) parsedObservations = parsed.observations;
      } catch {
        // If the model returned formatted text directly, use it as answer
        parsedAnswer = rawText;
      }

      return {
        answer: parsedAnswer,
        observations: parsedObservations,
        modelUsed: agent.model,
        agentName: agent.name,
        latencyMs,
        source: 'openrouter',
      };
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        throw new Error(`Request to ${agent.name} timed out after 20 seconds.`);
      }
      throw err;
    }
  }
}
