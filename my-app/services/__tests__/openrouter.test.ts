import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  OpenRouterService,
  OPENROUTER_AGENTS,
  OpenRouterAskParams,
} from '../openrouter';
import { FinancialSummary } from '../storage';

(globalThis as any).__DEV__ = true;

const MOCK_SUMMARY: FinancialSummary = {
  period: 'this_month',
  periodLabel: 'This Month',
  periodStartDate: '2026-10-01',
  periodEndDate: '2026-10-31',
  currency: 'USD',
  transactionCount: 8,
  recordedInflows: 520.0,
  recordedOutflows: 340.0,
  netCashFlow: 180.0,
  estimatedOperatingProfit: 165.0,
  operatingRevenue: 520.0,
  operatingExpenses: 355.0,
  unreviewedCount: 1,
  categoryBreakdown: [
    { category: 'stock_purchase', label: 'Stock / Inventory', amount: 240.0, percentage: 70 },
    { category: 'transport_fuel', label: 'Transport & Kombi', amount: 65.0, percentage: 19 },
    { category: 'mobile_money_fees', label: 'EcoCash & Bank Fees', amount: 18.0, percentage: 5 },
  ],
};

describe('OpenRouter Multi-Agent AI Service', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Agent Personas Configuration', () => {
    it('defines the 4 specialized Zimbabwean informal trade agents', () => {
      expect(OPENROUTER_AGENTS).toHaveLength(4);

      const ids = OPENROUTER_AGENTS.map((a) => a.id);
      expect(ids).toContain('till_auditor');
      expect(ids).toContain('market_strategist');
      expect(ids).toContain('vernacular_explainer');
      expect(ids).toContain('fast_copilot');
    });

    it('assigns frontier models to each persona', () => {
      const auditor = OPENROUTER_AGENTS.find((a) => a.id === 'till_auditor');
      expect(auditor?.model).toBe('deepseek/deepseek-chat');
      expect(auditor?.providerName).toBe('DeepSeek');

      const strategist = OPENROUTER_AGENTS.find((a) => a.id === 'market_strategist');
      expect(strategist?.model).toBe('anthropic/claude-sonnet-4.5');
      expect(strategist?.providerName).toBe('Anthropic');

      const vernacular = OPENROUTER_AGENTS.find((a) => a.id === 'vernacular_explainer');
      expect(vernacular?.model).toBe('meta-llama/llama-3.3-70b-instruct');
      expect(vernacular?.providerName).toBe('Meta Llama');

      const copilot = OPENROUTER_AGENTS.find((a) => a.id === 'fast_copilot');
      expect(copilot?.model).toBe('openai/gpt-4o-mini');
      expect(copilot?.providerName).toBe('OpenAI');
    });

    it('getAgentById returns requested agent or defaults to till auditor', () => {
      const strategist = OpenRouterService.getAgentById('market_strategist');
      expect(strategist.name).toBe('Market Strategist');

      const fallback = OpenRouterService.getAgentById('unknown_agent');
      expect(fallback.id).toBe('till_auditor');
    });
  });

  describe('API Key Verification', () => {
    it('validates empty API key', async () => {
      const res = await OpenRouterService.testApiKey('');
      expect(res.success).toBe(false);
      expect(res.message).toContain('valid OpenRouter API key');
    });

    it('handles successful key validation with budget metadata', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            label: 'sk-or-v1-test',
            limit_remaining: 98.45,
            is_free_tier: true,
          },
        }),
      } as any);

      const res = await OpenRouterService.testApiKey('sk-or-v1-testkey');
      expect(res.success).toBe(true);
      expect(res.message).toContain('$98.45 USD remaining');
      expect(res.limitRemainingUsd).toBe(98.45);
      expect(res.isFreeTier).toBe(true);
    });

    it('handles invalid key HTTP response', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({
          error: { message: 'Invalid API key provided' },
        }),
      } as any);

      const res = await OpenRouterService.testApiKey('bad-key');
      expect(res.success).toBe(false);
      expect(res.message).toContain('Invalid API key provided');
    });
  });

  describe('askOpenRouter Execution & Guardrails', () => {
    it('blocks blatantly out of scope queries before network call', async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy;

      const res = await OpenRouterService.askOpenRouter({
        apiKey: 'test-key',
        agentId: 'till_auditor',
        question: 'Who won the soccer match in Europe?',
        summary: MOCK_SUMMARY,
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(res.source).toBe('openrouter');
      expect(res.answer).toContain('strictly to your business finances');
      expect(res.observations[0]).toContain('restricted to tuckshop records');
    });

    it('calls OpenRouter endpoint with correct model, headers, and payload', async () => {
      let capturedUrl = '';
      let capturedOptions: any = null;

      globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
        capturedUrl = url.toString();
        capturedOptions = opts;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: 'Your stock purchases accounted for 70% of total outflows this month.',
                    observations: ['Stock is your biggest expense at $240.00.'],
                  }),
                },
              },
            ],
          }),
        });
      });

      const res = await OpenRouterService.askOpenRouter({
        apiKey: 'sk-or-v1-mykey',
        agentId: 'till_auditor',
        question: 'How much did I spend on stock this month?',
        language: 'en',
        currency: 'USD',
        summary: MOCK_SUMMARY,
      });

      expect(capturedUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(capturedOptions.headers['Authorization']).toBe('Bearer sk-or-v1-mykey');
      expect(capturedOptions.headers['HTTP-Referer']).toBe('https://cashflowmate.co.zw');
      expect(capturedOptions.headers['X-Title']).toBe('CashFlow Mate ZIM Trader OS');

      const body = JSON.parse(capturedOptions.body);
      expect(body.model).toBe('deepseek/deepseek-chat');
      expect(body.messages[0].content).toContain('STRICT DOMAIN & SCOPE BOUNDARY RULES');
      expect(body.messages[0].content).toContain('YOU ARE THE TILL AUDITOR PERSONA');

      expect(res.answer).toBe('Your stock purchases accounted for 70% of total outflows this month.');
      expect(res.observations).toEqual(['Stock is your biggest expense at $240.00.']);
      expect(res.modelUsed).toBe('deepseek/deepseek-chat');
      expect(res.agentName).toBe('Till Auditor');
    });

    it('handles raw text fallback when model returns unformatted text', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: 'Mari yekutenga zvitoro ndiyo yakawanda mwedzi uno.',
              },
            },
          ],
        }),
      } as any);

      const res = await OpenRouterService.askOpenRouter({
        apiKey: 'key',
        agentId: 'vernacular_explainer',
        question: 'Imarii yandakashandisa kutenga zvitoro?',
        language: 'sn',
        summary: MOCK_SUMMARY,
      });

      expect(res.answer).toBe('Mari yekutenga zvitoro ndiyo yakawanda mwedzi uno.');
      expect(res.agentName).toBe('Vernacular Guide');
      expect(res.modelUsed).toBe('meta-llama/llama-3.3-70b-instruct');
    });
  });
});
