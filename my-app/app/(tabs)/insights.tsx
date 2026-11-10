import React, { useState, useCallback, useEffect } from 'react';
import {
  ScrollView,
  View,
  Text,
  StyleSheet,
  Pressable,
  ActivityIndicator,
  Platform,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, router } from 'expo-router';
import Colors, { EmeraldTokens, BlueTokens } from '@/constants/Colors';
import { DesignTokens } from '@/constants/DesignTokens';
import { useColorScheme } from '@/components/useColorScheme';
import {
  BusinessProfile,
  MobileStorageService,
  MobileTransaction,
  MobileDebt,
  formatMoney,
  CATEGORIES,
} from '@/services/storage';
import { MobileNetworkService, NetworkConnectionState } from '@/services/network';
import {
  GeminiService,
  isBlatantlyOutOfScope,
  getOutOfScopeRefusal,
} from '@/services/gemini';
import {
  OpenRouterService,
  OPENROUTER_AGENTS,
  OpenRouterAgent,
  OpenRouterKeyTestResult,
} from '@/services/openrouter';
import { M3Badge } from '@/components/M3/M3Badge';
import { M3Button } from '@/components/M3/M3Button';
import { M3Input } from '@/components/M3/M3Input';
import { useLanguage } from '@/context/LanguageContext';
import { SupportedLanguage } from '@/services/i18n';
import { SecureVault } from '@/utils/secureVault';

const QUICK_QUESTIONS_MAP: Record<SupportedLanguage, string[]> = {
  en: [
    'What did I spend the most money on this month?',
    'Why is cash flow different from my profit?',
    'How much did I spend on stock and inventory?',
    'What transactions still need my review?',
  ],
  sn: [
    'Ndechipi chanyanya kudya mari mwedzi uno?',
    'Nei mari yasara yakasiyana nepurofiti?',
    'Imarii yandakashandisa kutenga zvitoro?',
    'Ndezvipi zvinyorwa zvinoda kuongororwa?',
  ],
  nd: [
    'Yiziphi izindleko ezinkulu kule inyanga?',
    'Kungani imali eseleyo yehlukene lenzuzo?',
    'Yimalini engiyisebenzise empahleni yesitolo?',
    'Yimaphi amarekhodi adinga ukuhlolwa?',
  ],
};

export default function InsightsScreen() {
  const colorScheme = useColorScheme();
  const theme = Colors[colorScheme];
  const { language, setLanguage, t, supportedLanguages } = useLanguage();

  const [question, setQuestion] = useState('');
  const [transactions, setTransactions] = useState<MobileTransaction[]>([]);
  const [debts, setDebts] = useState<MobileDebt[]>([]);
  const [business, setBusiness] = useState<BusinessProfile | null>(null);

  // AI Response state
  const [answer, setAnswer] = useState<string | null>(null);
  const [observations, setObservations] = useState<string[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [activeEngineSource, setActiveEngineSource] = useState<'openrouter' | 'gemini_flash' | 'offline_engine'>('offline_engine');
  const [activeModelUsed, setActiveModelUsed] = useState<string>('');
  const [activeAgentName, setActiveAgentName] = useState<string>('');
  const [activeLatencyMs, setActiveLatencyMs] = useState<number | null>(null);

  // Multi-Provider & Agent State
  const [aiProvider, setAiProviderState] = useState<'openrouter' | 'gemini'>('openrouter');
  const [openRouterApiKey, setOpenRouterApiKey] = useState<string>('');
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('till_auditor');

  // Modal Configuration State
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'openrouter' | 'gemini'>('openrouter');
  const [tempOpenRouterKey, setTempOpenRouterKey] = useState('');
  const [tempGeminiKey, setTempGeminiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [isTestingKey, setIsTestingKey] = useState(false);
  const [keyTestMessage, setKeyTestMessage] = useState<{ success: boolean; text: string; details?: string } | null>(null);

  // Wi-Fi Connection & Notification State
  const [networkState, setNetworkState] = useState<NetworkConnectionState>({
    isConnected: true,
    isWifi: true,
    isCellular: false,
    connectionType: 'wifi',
    details: 'Checking network status...',
  });
  const [isCheckingNetwork, setIsCheckingNetwork] = useState(false);
  const [notificationToast, setNotificationToast] = useState<{
    type: 'warning' | 'info';
    title: string;
    message: string;
  } | null>(null);

  const currency = business?.currency || 'USD';
  const currentAgent = OpenRouterService.getAgentById(selectedAgentId);

  const refreshNetworkState = useCallback(async () => {
    setIsCheckingNetwork(true);
    const net = await MobileNetworkService.checkConnection();
    setNetworkState(net);
    setIsCheckingNetwork(false);
    return net;
  }, []);

  const loadData = useCallback(async () => {
    const [txs, profile, allDebts, gKey, orKey, provider, agentId] = await Promise.all([
      MobileStorageService.getTransactions(),
      MobileStorageService.getBusiness(),
      MobileStorageService.getDebts(),
      MobileStorageService.getGeminiApiKey(),
      MobileStorageService.getOpenRouterApiKey(),
      MobileStorageService.getAiProvider(),
      MobileStorageService.getSelectedOpenRouterAgent(),
    ]);
    setTransactions(txs);
    setBusiness(profile);
    setDebts(allDebts);
    setGeminiApiKey(gKey);
    setOpenRouterApiKey(orKey);
    setTempGeminiKey(gKey);
    setTempOpenRouterKey(orKey);
    setAiProviderState(provider);
    setModalTab(provider);
    setSelectedAgentId(agentId || 'till_auditor');
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
      refreshNetworkState();
    }, [loadData, refreshNetworkState])
  );

  const toggleSimulateWifi = async () => {
    const current = MobileNetworkService.getSimulatedWifiOverride();
    const next = current === false ? true : false;
    MobileNetworkService.setSimulatedWifiOverride(next);
    const net = await refreshNetworkState();
    if (!net.isWifi) {
      setNotificationToast({
        type: 'warning',
        title: t('not_connected_wifi_title'),
        message: t('not_connected_wifi_desc'),
      });
    } else {
      setNotificationToast(null);
    }
  };

  const handleSelectAgent = async (agentId: string) => {
    setSelectedAgentId(agentId);
    await MobileStorageService.setSelectedOpenRouterAgent(agentId);
  };

  const handleSelectProvider = async (provider: 'openrouter' | 'gemini') => {
    setAiProviderState(provider);
    await MobileStorageService.setAiProvider(provider);
  };

  const handleSaveOpenRouterKey = async () => {
    const cleaned = tempOpenRouterKey.trim();
    await MobileStorageService.setOpenRouterApiKey(cleaned);
    setOpenRouterApiKey(cleaned);
    await MobileStorageService.setAiProvider('openrouter');
    setAiProviderState('openrouter');
    setIsApiKeyModalOpen(false);
    Alert.alert(
      'OpenRouter AI Active',
      cleaned
        ? 'OpenRouter multi-agent AI intelligence is now active with DeepSeek R1, Claude 3.5, Llama 3.3, and GPT-4o!'
        : 'OpenRouter API key cleared.'
    );
  };

  const handleRemoveOpenRouterKey = async () => {
    await MobileStorageService.clearOpenRouterApiKey();
    setOpenRouterApiKey('');
    setTempOpenRouterKey('');
    setKeyTestMessage(null);
    Alert.alert('Key Removed', 'OpenRouter API key removed from secure storage.');
  };

  const handleSaveGeminiKey = async () => {
    const cleaned = tempGeminiKey.trim();
    await MobileStorageService.setGeminiApiKey(cleaned);
    setGeminiApiKey(cleaned);
    await MobileStorageService.setAiProvider('gemini');
    setAiProviderState('gemini');
    setIsApiKeyModalOpen(false);
    Alert.alert(
      'Gemini AI Configured',
      cleaned
        ? 'Real Google Gemini 1.5 Flash is active with strict tuckshop domain guardrails.'
        : 'Gemini API key cleared.'
    );
  };

  const handleRemoveGeminiKey = async () => {
    await MobileStorageService.clearGeminiApiKey();
    setGeminiApiKey('');
    setTempGeminiKey('');
    setKeyTestMessage(null);
    Alert.alert('Key Removed', 'Google Gemini API key removed from secure storage.');
  };

  const handleTestKey = async () => {
    setIsTestingKey(true);
    setKeyTestMessage(null);

    if (modalTab === 'openrouter') {
      if (!tempOpenRouterKey.trim()) {
        setIsTestingKey(false);
        setKeyTestMessage({ success: false, text: 'Please enter an OpenRouter key first.' });
        return;
      }
      const result = await OpenRouterService.testApiKey(tempOpenRouterKey.trim());
      setIsTestingKey(false);
      setKeyTestMessage({
        success: result.success,
        text: result.message,
        details: result.limitRemainingUsd !== undefined ? `Active Budget: $${result.limitRemainingUsd.toFixed(2)} USD` : undefined,
      });
    } else {
      if (!tempGeminiKey.trim()) {
        setIsTestingKey(false);
        setKeyTestMessage({ success: false, text: 'Please enter a Google Gemini key first.' });
        return;
      }
      const result = await GeminiService.testApiKey(tempGeminiKey.trim());
      setIsTestingKey(false);
      setKeyTestMessage({ success: result.success, text: result.message });
    }
  };

  const executeAiQuery = async (query: string, isOffline: boolean) => {
    setIsThinking(true);
    setAnswer(null);
    setActiveLatencyMs(null);

    // 1. Client-Side Scope Guardrail Check
    if (isBlatantlyOutOfScope(query)) {
      setIsThinking(false);
      setAnswer(getOutOfScopeRefusal(language));
      setObservations([
        'CashFlow Mate AI is strictly restricted to tuckshop records, transactions, debts, and till operations.',
      ]);
      setActiveEngineSource(aiProvider === 'openrouter' ? 'openrouter' : 'gemini_flash');
      setActiveModelUsed(aiProvider === 'openrouter' ? currentAgent.model : 'gemini-1.5-flash');
      setActiveAgentName(aiProvider === 'openrouter' ? currentAgent.name : 'Gemini AI');
      return;
    }

    const summary = MobileStorageService.calculateSummary(transactions, {
      period: 'this_month',
      currency,
    });
    const cashbox = MobileStorageService.calculateMultiCurrencyCashbox(transactions);

    // 2. OpenRouter Multi-Agent Execution (When OpenRouter is active and key exists)
    if (!isOffline && aiProvider === 'openrouter' && openRouterApiKey.trim()) {
      try {
        const openRouterRes = await OpenRouterService.askOpenRouter({
          apiKey: openRouterApiKey,
          agentId: selectedAgentId,
          question: query,
          language,
          currency,
          summary,
          recentTransactions: transactions,
          debts,
          cashbox,
        });

        setAnswer(openRouterRes.answer);
        setObservations(openRouterRes.observations);
        setActiveEngineSource('openrouter');
        setActiveModelUsed(openRouterRes.modelUsed);
        setActiveAgentName(openRouterRes.agentName);
        setActiveLatencyMs(openRouterRes.latencyMs);
        setIsThinking(false);
        return;
      } catch (err: any) {
        console.warn('OpenRouter API call failed, falling back to offline engine:', err);
        Alert.alert(
          'OpenRouter Notice',
          `${err.message || 'Could not reach OpenRouter API.'}\n\nFalling back to local offline financial engine.`
        );
      }
    }

    // 3. Real Google Gemini Flash Execution (When Gemini is active and key exists)
    if (!isOffline && aiProvider === 'gemini' && geminiApiKey.trim()) {
      try {
        const startTime = Date.now();
        const geminiRes = await GeminiService.askGemini({
          apiKey: geminiApiKey,
          question: query,
          language,
          currency,
          summary,
          recentTransactions: transactions,
          debts,
          cashbox,
        });

        setAnswer(geminiRes.answer);
        setObservations(geminiRes.observations);
        setActiveEngineSource('gemini_flash');
        setActiveModelUsed('gemini-1.5-flash');
        setActiveAgentName('Google Gemini');
        setActiveLatencyMs(Date.now() - startTime);
        setIsThinking(false);
        return;
      } catch (err: any) {
        console.warn('Gemini API call failed, falling back to offline engine:', err);
        Alert.alert(
          'Gemini Live Notice',
          `${err.message || 'Could not reach Gemini API.'}\n\nFalling back to local offline financial engine.`
        );
      }
    }

    // 4. Fallback: Local Deterministic Financial Rule Engine
    setActiveEngineSource('offline_engine');
    setActiveModelUsed('deterministic-rules');
    setActiveAgentName('Offline Financial Engine');
    setActiveLatencyMs(12);

    const topExpense = summary.categoryBreakdown[0];
    const lower = query.toLowerCase();

    const matchedCategory = /stock|inventory|restock/.test(lower)
      ? 'stock_purchase'
      : /kombi|transport|fuel|haulage/.test(lower)
      ? 'transport_fuel'
      : /rent|stall|council/.test(lower)
      ? 'rent'
      : /fee|ecocash|bank|imtt|charge/.test(lower)
      ? 'mobile_money_fees'
      : /zetdc|electric|token|power|water/.test(lower)
      ? 'utilities_electricity'
      : /drawing|personal|family|school/.test(lower)
      ? 'owner_drawings'
      : null;

    const wantsReview = /review|pending|uncategor|attention/.test(lower);
    const wantsProfit = /profit|margin/.test(lower);

    let generatedAnswer = '';
    const facts: string[] = [];

    if (wantsProfit) {
      generatedAnswer =
        language === 'sn'
          ? `Mari yasara (${formatMoney(summary.netCashFlow, currency)}) yakasiyana nepurofiti (${formatMoney(summary.estimatedOperatingProfit, currency)}) nekuti mari yasara inosanganisira mari yekubvisa yemunhu pachake nemari yezvikwereti. Purofiti inotarisa kutengesa chete bvisa mari dzekushandisa muvhiki.`
          : language === 'nd'
          ? `Imali eseleyo (${formatMoney(summary.netCashFlow, currency)}) yehlukene lenzuzo (${formatMoney(summary.estimatedOperatingProfit, currency)}) ngoba imali eseleyo ifaka imali oyikhuphe ekhaya lezibhadalo zezikwelede. Inzuzo ikhangela inzuzo yempahla kuphela kususiwe izindleko zansukuzonke.`
          : `Net cash flow (${formatMoney(summary.netCashFlow, currency)}) differs from operating profit (${formatMoney(summary.estimatedOperatingProfit, currency)}) because net cash flow includes personal drawings and loan transactions, whereas operating profit strictly tracks trade revenue minus day-to-day operating costs.`;

      facts.push(`Net Cash Flow: ${formatMoney(summary.netCashFlow, currency)}`);
      facts.push(`Estimated Operating Profit: ${formatMoney(summary.estimatedOperatingProfit, currency)}`);
    } else if (matchedCategory) {
      const catInfo = CATEGORIES[matchedCategory];
      const catSpent = summary.categoryBreakdown.find((c) => c.category === matchedCategory);
      const amt = catSpent ? catSpent.amount : 0;
      const pct = catSpent ? catSpent.percentage : 0;

      generatedAnswer =
        language === 'sn'
          ? `Pamusoro pe ${catInfo?.label || matchedCategory}, mwedzi uno wakashandisa ${formatMoney(amt, currency)}, inova chikamu che ${pct}% chemari yose yabuda.`
          : language === 'nd'
          ? `Kuzindleko ze ${catInfo?.label || matchedCategory}, kule inyanga usebenzise ${formatMoney(amt, currency)}, okungamaphesenti angu ${pct}% emalini yonke ephumileyo.`
          : `For ${catInfo?.label || matchedCategory}, you recorded ${formatMoney(amt, currency)} this month, representing ${pct}% of your total outflows.`;

      facts.push(`${catInfo?.label || matchedCategory}: ${formatMoney(amt, currency)} (${pct}% of total outflows)`);
    } else if (wantsReview) {
      generatedAnswer =
        language === 'sn'
          ? `Une zvinyorwa zvinoita ${summary.unreviewedCount} zvisati zvaongororwa zvakakwana. Ndapota zviise muzvikamu zvakakodzera kuti mabhuku ave pachena.`
          : language === 'nd'
          ? `Ulamarekhodi angu ${summary.unreviewedCount} angakahlolwa kuhle. Sicela uwafake ezindaweni zawo ezifaneleyo ukuze amabhuku acace.`
          : `You have ${summary.unreviewedCount} unreviewed transactions requiring verification to keep your financial ledger audit-ready.`;

      facts.push(`Unreviewed Transactions: ${summary.unreviewedCount}`);
    } else if (topExpense) {
      generatedAnswer =
        language === 'sn'
          ? `Chinhu chikuru chakatengwa mwedzi uno ndeche ${topExpense.label}, zvakatora ${formatMoney(topExpense.amount, currency)} (${topExpense.percentage}% chemari yose yabuda).`
          : language === 'nd'
          ? `Izindleko ezinkulu kakhulu kule inyanga ngeze ${topExpense.label}, okuthathe ${formatMoney(topExpense.amount, currency)} (${topExpense.percentage}% emalini yonke ephumileyo).`
          : `Your largest expense this month was ${topExpense.label}, totaling ${formatMoney(topExpense.amount, currency)} (${topExpense.percentage}% of total outflows).`;

      facts.push(`Highest Outflow: ${topExpense.label} at ${formatMoney(topExpense.amount, currency)}`);
      facts.push(`Total Outflows Recorded: ${formatMoney(summary.recordedOutflows, currency)}`);
    } else {
      generatedAnswer =
        language === 'sn'
          ? `Parizvino hapana zvinyorwa zvakawanda zvakanyorwa zvemwedzi uno. Nyora zvinyorwa kuti muone zviri kuitika.`
          : language === 'nd'
          ? `Okwakhathesi akulamarekhodi amanengi kule inyanga. Bhala okwenzakalayo ukuze ubone ukuhamba kwemali.`
          : `Not enough transaction records found for this period to build a deep analysis. Record more sales or expenses to see detailed till breakdowns.`;
    }

    setAnswer(generatedAnswer);
    setObservations(facts);
    setIsThinking(false);
  };

  const handleAsk = (prefilledQuery?: string) => {
    const query = (prefilledQuery ?? question).trim();
    if (!query) return;

    if (!networkState.isWifi) {
      executeAiQuery(query, true);
      return;
    }

    const hasLiveKey =
      (aiProvider === 'openrouter' && Boolean(openRouterApiKey.trim())) ||
      (aiProvider === 'gemini' && Boolean(geminiApiKey.trim()));

    if (!hasLiveKey) {
      executeAiQuery(query, true);
      return;
    }

    executeAiQuery(query, false);
  };

  // Determine active live status
  const isLiveActive =
    (aiProvider === 'openrouter' && Boolean(openRouterApiKey.trim())) ||
    (aiProvider === 'gemini' && Boolean(geminiApiKey.trim()));

  return (
    <View style={styles.screenWrapper}>
      {/* 1. Deep Forest Emerald Header */}
      <View style={styles.emeraldHeader}>
        <View style={styles.topNavRow}>
          <Text style={styles.headerTitle}>{t('assistant_title')}</Text>
          <Pressable
            onPress={() => {
              setTempOpenRouterKey(openRouterApiKey);
              setTempGeminiKey(geminiApiKey);
              setModalTab(aiProvider);
              setKeyTestMessage(null);
              setIsApiKeyModalOpen(true);
            }}
            style={styles.headerActionBtn}
            accessibilityRole="button"
            accessibilityLabel="Configure AI Engine Keys"
          >
            <Ionicons name="key-outline" size={18} color={isLiveActive ? '#34D399' : '#FFFFFF'} />
          </Pressable>
        </View>

        <Text style={styles.headerSubtitle}>
          {t('assistant_subtitle')}
        </Text>

        {/* Language Selection Squircles in Header */}
        <View style={styles.langPillsRow}>
          {[
            { id: 'en', label: 'English' },
            { id: 'sn', label: 'ChiShona' },
            { id: 'nd', label: 'SiNdebele' },
          ].map((item) => {
            const isActive = language === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setLanguage(item.id as any)}
                style={[
                  styles.langPill,
                  {
                    backgroundColor: isActive
                      ? EmeraldTokens.mintCta
                      : 'rgba(255, 255, 255, 0.12)',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.langPillText,
                    {
                      color: isActive
                        ? EmeraldTokens.mintDarkText
                        : 'rgba(255, 255, 255, 0.85)',
                      fontWeight: isActive ? '700' : '500',
                    },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 2. White Curved Body Sheet */}
      <ScrollView
        style={styles.sheetContainer}
        contentContainerStyle={styles.sheetContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Engine Status & Guardrail Card */}
        <View style={styles.engineCard}>
          <View style={styles.engineLeft}>
            <View
              style={[
                styles.engineIconSquircle,
                {
                  backgroundColor: isLiveActive
                    ? (aiProvider === 'openrouter' ? '#FEF3C7' : '#E0F2FE')
                    : '#F1F5F9',
                },
              ]}
            >
              <Ionicons
                name={
                  isLiveActive
                    ? (aiProvider === 'openrouter' ? currentAgent.icon : 'sparkles')
                    : 'shield-checkmark-outline'
                }
                size={18}
                color={
                  isLiveActive
                    ? (aiProvider === 'openrouter' ? currentAgent.accentColor : '#0284C7')
                    : '#64748B'
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.engineTitle}>
                  {aiProvider === 'openrouter' && openRouterApiKey
                    ? `${currentAgent.name} (${currentAgent.providerName})`
                    : geminiApiKey
                    ? 'Google Gemini 1.5 Flash'
                    : 'Offline Financial Engine'}
                </Text>
                <M3Badge
                  label={isLiveActive ? (aiProvider === 'openrouter' ? 'OPENROUTER' : 'GEMINI LIVE') : 'OFFLINE'}
                  variant={isLiveActive ? 'mint' : 'amber'}
                />
              </View>
              <Text style={styles.engineSub}>
                {isLiveActive
                  ? (aiProvider === 'openrouter'
                      ? `Model: ${currentAgent.model} • Strict domain locked`
                      : 'Active with strict tuckshop domain guardrails')
                  : 'Free deterministic till calculations'}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => {
              setTempOpenRouterKey(openRouterApiKey);
              setTempGeminiKey(geminiApiKey);
              setModalTab(aiProvider);
              setKeyTestMessage(null);
              setIsApiKeyModalOpen(true);
            }}
            style={styles.engineConfigBtn}
            accessibilityRole="button"
            accessibilityLabel="Configure AI Engine Keys"
          >
            <Ionicons name="options-outline" size={13} color={EmeraldTokens.deepPine} />
            <Text style={styles.engineConfigBtnText}>
              {isLiveActive ? 'Manage' : 'Connect'}
            </Text>
          </Pressable>
        </View>

        {/* 4 Specialized Agent Personas Switcher (Only visible when OpenRouter mode is selected or configured) */}
        <View style={styles.agentSelectorSection}>
          <View style={styles.agentSectionHeader}>
            <Text style={styles.agentSectionTitle}>Select AI Financial Agent</Text>
            <Pressable
              onPress={() => {
                setTempOpenRouterKey(openRouterApiKey);
                setTempGeminiKey(geminiApiKey);
                setModalTab('openrouter');
                setKeyTestMessage(null);
                setIsApiKeyModalOpen(true);
              }}
              hitSlop={8}
            >
              <Text style={styles.agentSectionLink}>OpenRouter Config</Text>
            </Pressable>
          </View>

          <View style={styles.agentGrid}>
            {OPENROUTER_AGENTS.map((ag) => {
              const isSelected = selectedAgentId === ag.id && aiProvider === 'openrouter';
              return (
                <Pressable
                  key={ag.id}
                  onPress={() => {
                    handleSelectAgent(ag.id);
                    handleSelectProvider('openrouter');
                  }}
                  style={[
                    styles.agentCard,
                    isSelected && styles.agentCardSelected,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${ag.name} AI Agent`}
                >
                  <View style={styles.agentCardTop}>
                    <View
                      style={[
                        styles.agentIconSquircle,
                        { backgroundColor: isSelected ? ag.accentColor + '18' : '#F1F5F9' },
                      ]}
                    >
                      <Ionicons
                        name={ag.icon as any}
                        size={16}
                        color={isSelected ? ag.accentColor : '#64748B'}
                      />
                    </View>
                    <View
                      style={[
                        styles.agentBadge,
                        isSelected && { backgroundColor: ag.accentColor + '20', borderColor: ag.accentColor },
                      ]}
                    >
                      <Text
                        style={[
                          styles.agentBadgeText,
                          isSelected && { color: ag.accentColor },
                        ]}
                      >
                        {ag.badgeLabel}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.agentCardName}>{ag.name}</Text>
                  <Text style={styles.agentCardModel}>{ag.model.split('/')[1]}</Text>
                  <Text style={styles.agentCardDesc} numberOfLines={2}>
                    {ag.roleDescription}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Connection & Wi-Fi Notification Banner */}
        {!networkState.isWifi ? (
          <View style={styles.noWifiCard}>
            <View style={styles.noWifiHeaderRow}>
              <View style={styles.noWifiIconSquircle}>
                <Ionicons name="wifi-outline" size={18} color="#D97706" />
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.noWifiTitleRow}>
                  <Text style={styles.noWifiTitle}>{t('not_connected_wifi_title')}</Text>
                  <View style={styles.noWifiBadge}>
                    <Text style={styles.noWifiBadgeText}>NO WI-FI</Text>
                  </View>
                </View>
                <Text style={styles.noWifiDesc}>{t('not_connected_wifi_desc')}</Text>
              </View>
            </View>

            <View style={styles.noWifiActionsRow}>
              <Pressable
                onPress={refreshNetworkState}
                style={styles.noWifiBtnSecondary}
                accessibilityRole="button"
                accessibilityLabel="Check Wi-Fi network connection"
              >
                <Ionicons
                  name={isCheckingNetwork ? 'sync' : 'refresh'}
                  size={14}
                  color="#92400E"
                />
                <Text style={styles.noWifiBtnSecondaryText}>
                  {isCheckingNetwork ? 'Checking...' : t('check_wifi_btn')}
                </Text>
              </Pressable>

              <Pressable
                onPress={toggleSimulateWifi}
                style={styles.noWifiBtnGhost}
                accessibilityRole="button"
                accessibilityLabel="Simulate Wi-Fi state for testing"
              >
                <Ionicons name="options-outline" size={13} color="#B45309" />
                <Text style={styles.noWifiBtnGhostText}>
                  {MobileNetworkService.getSimulatedWifiOverride() === false ? 'Restore Real Wi-Fi' : 'Simulate No Wi-Fi'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.wifiConnectedCard}>
            <View style={styles.wifiConnectedDot} />
            <Ionicons name="wifi" size={14} color="#16A34A" />
            <Text style={styles.wifiConnectedText}>{t('wifi_connected')}</Text>
            <Pressable
              onPress={toggleSimulateWifi}
              style={styles.wifiTestBtn}
              accessibilityRole="button"
              accessibilityLabel="Test without Wi-Fi"
            >
              <Text style={styles.wifiTestBtnText}>Test No Wi-Fi</Text>
            </Pressable>
          </View>
        )}

        {/* Question Input Card */}
        <View style={styles.askCard}>
          <View style={styles.inputRow}>
            <Ionicons name="chatbubble-ellipses-outline" size={20} color={EmeraldTokens.deepPine} />
            <TextInput
              value={question}
              onChangeText={setQuestion}
              placeholder={t('ask_placeholder')}
              placeholderTextColor={EmeraldTokens.textSubtle}
              style={styles.textInput}
              onSubmitEditing={() => handleAsk()}
            />
          </View>
          <M3Button
            label={isThinking ? t('analyzing_button') : t('ask_button')}
            variant="mint"
            size="md"
            disabled={isThinking || !question.trim()}
            onPress={() => handleAsk()}
            style={{ marginTop: 10 }}
          />
        </View>

        {/* Common Quick Questions */}
        <Text style={styles.sectionHeading}>{t('quick_questions_title')}</Text>
        <View style={styles.quickGrid}>
          {(QUICK_QUESTIONS_MAP[language] || QUICK_QUESTIONS_MAP.en).map((q, idx) => (
            <Pressable
              key={idx}
              onPress={() => {
                setQuestion(q);
                handleAsk(q);
              }}
              style={({ pressed }) => [
                styles.quickChip,
                { transform: [{ scale: pressed ? 0.98 : 1 }] },
              ]}
            >
              <Ionicons name="help-circle-outline" size={16} color={EmeraldTokens.deepPine} />
              <Text style={styles.quickChipText}>{q}</Text>
            </Pressable>
          ))}
        </View>

        {/* Response Card */}
        {isThinking && (
          <View style={styles.thinkingBox}>
            <ActivityIndicator size="small" color={EmeraldTokens.deepPine} />
            <Text style={styles.thinkingText}>
              {isLiveActive && networkState.isWifi
                ? (aiProvider === 'openrouter'
                    ? `Consulting ${currentAgent.name} (${currentAgent.model})...`
                    : 'Consulting Google Gemini 1.5 Flash...')
                : t('thinking_text')}
            </Text>
          </View>
        )}

        {answer && (
          <View style={styles.answerCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap', gap: 6 }}>
              {activeEngineSource === 'openrouter' ? (
                <View style={[styles.providerNoticeSquircle, { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }]}>
                  <Ionicons name="server-outline" size={13} color="#D97706" />
                  <Text style={[styles.providerNoticeText, { color: '#92400E' }]}>
                    {activeAgentName} • {activeModelUsed}
                  </Text>
                  {activeLatencyMs !== null && (
                    <Text style={styles.latencyTag}>{activeLatencyMs}ms</Text>
                  )}
                </View>
              ) : activeEngineSource === 'gemini_flash' ? (
                <View style={[styles.providerNoticeSquircle, { backgroundColor: '#E0F2FE', borderColor: '#BAE6FD' }]}>
                  <Ionicons name="sparkles" size={13} color="#0284C7" />
                  <Text style={[styles.providerNoticeText, { color: '#0369A1' }]}>
                    Gemini 1.5 Flash
                  </Text>
                  {activeLatencyMs !== null && (
                    <Text style={styles.latencyTag}>{activeLatencyMs}ms</Text>
                  )}
                </View>
              ) : (
                <View style={[styles.providerNoticeSquircle, { backgroundColor: '#F1F5F9', borderColor: '#E2E8F0' }]}>
                  <Ionicons name="calculator-outline" size={13} color="#64748B" />
                  <Text style={[styles.providerNoticeText, { color: '#475569' }]}>
                    {t('offline_generated_badge')}
                  </Text>
                </View>
              )}

              <View style={styles.guardrailSquircle}>
                <Ionicons name="lock-closed" size={11} color={EmeraldTokens.deepPine} />
                <Text style={styles.guardrailSquircleText}>Tuckshop Scope Locked</Text>
              </View>
            </View>

            <View style={styles.answerHeader}>
              <View style={[styles.miniIconSquircle, { backgroundColor: EmeraldTokens.pastelMint }]}>
                <Ionicons name="sparkles" size={16} color={EmeraldTokens.pastelMintText} />
              </View>
              <Text style={styles.answerTitle}>{t('explanation_title')}</Text>
            </View>

            <Text style={styles.answerBody}>{answer}</Text>

            {observations.length > 0 && (
              <View style={styles.obsList}>
                <Text style={styles.obsHeading}>{t('verified_facts')}:</Text>
                {observations.map((obs, i) => (
                  <View key={i} style={styles.obsItem}>
                    <Ionicons name="checkmark-circle" size={14} color={EmeraldTokens.pastelMintText} />
                    <Text style={styles.obsText}>{obs}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {/* Compliance & AI Disclaimer Banner */}
        <Pressable
          onPress={() => router.push('/legal' as any)}
          style={styles.legalDisclaimerBox}
          accessibilityRole="button"
          accessibilityLabel="Read AI financial disclaimer and legal terms"
        >
          <Ionicons name="information-circle-outline" size={16} color="#047857" />
          <Text style={styles.legalDisclaimerText}>
            CashFlow Mate AI is an assistive calculation tool and does not constitute certified legal,
            tax, or financial advice.{' '}
            <Text style={styles.legalDisclaimerLink}>View Legal &amp; Trust Center &rarr;</Text>
          </Text>
        </Pressable>
      </ScrollView>

      {/* 3. Multi-Engine & API Key Configuration Modal */}
      <Modal
        visible={isApiKeyModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setIsApiKeyModalOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderLeft}>
                <View style={styles.modalIconSquircle}>
                  <Ionicons name="hardware-chip-outline" size={18} color={EmeraldTokens.deepPine} />
                </View>
                <Text style={styles.modalTitle}>AI Engine Configuration</Text>
              </View>
              <Pressable
                onPress={() => setIsApiKeyModalOpen(false)}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel="Close Configuration Modal"
              >
                <Ionicons name="close" size={22} color={EmeraldTokens.textSlate} />
              </Pressable>
            </View>

            {/* Provider Segmented Switcher */}
            <View style={styles.modalTabRow}>
              <Pressable
                onPress={() => {
                  setModalTab('openrouter');
                  setKeyTestMessage(null);
                }}
                style={[
                  styles.modalTabBtn,
                  modalTab === 'openrouter' && styles.modalTabBtnActive,
                ]}
              >
                <Ionicons
                  name="grid-outline"
                  size={14}
                  color={modalTab === 'openrouter' ? '#065F46' : '#64748B'}
                />
                <Text
                  style={[
                    styles.modalTabBtnText,
                    modalTab === 'openrouter' && styles.modalTabBtnTextActive,
                  ]}
                >
                  OpenRouter Multi-Agent
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setModalTab('gemini');
                  setKeyTestMessage(null);
                }}
                style={[
                  styles.modalTabBtn,
                  modalTab === 'gemini' && styles.modalTabBtnActive,
                ]}
              >
                <Ionicons
                  name="sparkles-outline"
                  size={14}
                  color={modalTab === 'gemini' ? '#065F46' : '#64748B'}
                />
                <Text
                  style={[
                    styles.modalTabBtnText,
                    modalTab === 'gemini' && styles.modalTabBtnTextActive,
                  ]}
                >
                  Google Gemini Direct
                </Text>
              </Pressable>
            </View>

            {/* Guardrail Explainer Banner */}
            <View style={styles.guardrailBanner}>
              <View style={styles.guardrailBannerHeader}>
                <Ionicons name="shield-checkmark" size={16} color="#047857" />
                <Text style={styles.guardrailBannerTitle}>Strict Domain Guardrails Active</Text>
              </View>
              <Text style={styles.guardrailBannerDesc}>
                {modalTab === 'openrouter'
                  ? 'OpenRouter gives you DeepSeek R1, Claude 3.5, Llama 3.3, and GPT-4o Mini with airtight boundaries for tuckshop operations and multi-currency till balancing.'
                  : 'Gemini is constrained by built-in system rules to ONLY answer questions regarding your CashFlow Mate records, sales, expenses, debts, and till drawers.'}
              </Text>
            </View>

            {/* OpenRouter Form */}
            {modalTab === 'openrouter' ? (
              <View>
                {openRouterApiKey ? (
                  <View style={styles.vaultActiveBox}>
                    <Ionicons name="lock-closed" size={14} color="#059669" />
                    <Text style={styles.vaultActiveText}>
                      Vault Key: {SecureVault.maskApiKey(openRouterApiKey)}
                    </Text>
                  </View>
                ) : null}

                <View style={{ position: 'relative' }}>
                  <M3Input
                    label="OpenRouter API Key"
                    placeholder={openRouterApiKey ? "Paste new key to replace" : "sk-or-v1-..."}
                    value={tempOpenRouterKey}
                    onChangeText={setTempOpenRouterKey}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showKey}
                  />
                  <Pressable
                    onPress={() => setShowKey(!showKey)}
                    style={styles.eyeToggleBtn}
                    accessibilityRole="button"
                    accessibilityLabel={showKey ? "Hide API key" : "Show API key"}
                  >
                    <Ionicons
                      name={showKey ? "eye-off-outline" : "eye-outline"}
                      size={18}
                      color={EmeraldTokens.textMuted}
                    />
                  </Pressable>
                </View>

                {keyTestMessage && (
                  <View
                    style={[
                      styles.testFeedbackBox,
                      {
                        backgroundColor: keyTestMessage.success ? '#ECFDF5' : '#FEF2F2',
                        borderColor: keyTestMessage.success ? '#A7F3D0' : '#FECACA',
                      },
                    ]}
                  >
                    <Ionicons
                      name={keyTestMessage.success ? 'checkmark-circle' : 'alert-circle'}
                      size={15}
                      color={keyTestMessage.success ? '#059669' : '#DC2626'}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.testFeedbackText,
                          { color: keyTestMessage.success ? '#065F46' : '#991B1B' },
                        ]}
                      >
                        {keyTestMessage.text}
                      </Text>
                      {keyTestMessage.details && (
                        <Text style={styles.testFeedbackDetails}>
                          {keyTestMessage.details}
                        </Text>
                      )}
                    </View>
                  </View>
                )}

                <View style={styles.modalActionRow}>
                  <M3Button
                    label={isTestingKey ? 'VERIFYING...' : 'TEST KEY'}
                    variant="outlined"
                    size="md"
                    disabled={isTestingKey || !tempOpenRouterKey.trim()}
                    onPress={handleTestKey}
                    style={{ flex: 1 }}
                  />
                  <M3Button
                    label="SAVE & ACTIVATE"
                    variant="mint"
                    size="md"
                    onPress={handleSaveOpenRouterKey}
                    style={{ flex: 1 }}
                  />
                </View>

                {openRouterApiKey ? (
                  <Pressable onPress={handleRemoveOpenRouterKey} style={styles.removeKeyBtn}>
                    <Ionicons name="trash-outline" size={14} color="#DC2626" />
                    <Text style={styles.removeKeyBtnText}>Remove OpenRouter Key</Text>
                  </Pressable>
                ) : null}

                <Text style={styles.getApiKeyHelpText}>
                  Get an OpenRouter key with access to all models at{' '}
                  <Text style={{ fontWeight: '700', color: EmeraldTokens.deepPine }}>
                    openrouter.ai/keys
                  </Text>
                </Text>
              </View>
            ) : (
              /* Google Gemini Form */
              <View>
                {geminiApiKey ? (
                  <View style={styles.vaultActiveBox}>
                    <Ionicons name="lock-closed" size={14} color="#059669" />
                    <Text style={styles.vaultActiveText}>
                      Vault Key: {SecureVault.maskApiKey(geminiApiKey)}
                    </Text>
                  </View>
                ) : null}

                <View style={{ position: 'relative' }}>
                  <M3Input
                    label="Google Gemini API Key"
                    placeholder={geminiApiKey ? "Paste new key to replace" : "AIzaSy... key from Google AI Studio"}
                    value={tempGeminiKey}
                    onChangeText={setTempGeminiKey}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showKey}
                  />
                  <Pressable
                    onPress={() => setShowKey(!showKey)}
                    style={styles.eyeToggleBtn}
                    accessibilityRole="button"
                    accessibilityLabel={showKey ? "Hide API key" : "Show API key"}
                  >
                    <Ionicons
                      name={showKey ? "eye-off-outline" : "eye-outline"}
                      size={18}
                      color={EmeraldTokens.textMuted}
                    />
                  </Pressable>
                </View>

                {keyTestMessage && (
                  <View
                    style={[
                      styles.testFeedbackBox,
                      {
                        backgroundColor: keyTestMessage.success ? '#ECFDF5' : '#FEF2F2',
                        borderColor: keyTestMessage.success ? '#A7F3D0' : '#FECACA',
                      },
                    ]}
                  >
                    <Ionicons
                      name={keyTestMessage.success ? 'checkmark-circle' : 'alert-circle'}
                      size={15}
                      color={keyTestMessage.success ? '#059669' : '#DC2626'}
                    />
                    <Text
                      style={[
                        styles.testFeedbackText,
                        { color: keyTestMessage.success ? '#065F46' : '#991B1B' },
                      ]}
                    >
                      {keyTestMessage.text}
                    </Text>
                  </View>
                )}

                <View style={styles.modalActionRow}>
                  <M3Button
                    label={isTestingKey ? 'VERIFYING...' : 'TEST KEY'}
                    variant="outlined"
                    size="md"
                    disabled={isTestingKey || !tempGeminiKey.trim()}
                    onPress={handleTestKey}
                    style={{ flex: 1 }}
                  />
                  <M3Button
                    label="SAVE & ACTIVATE"
                    variant="mint"
                    size="md"
                    onPress={handleSaveGeminiKey}
                    style={{ flex: 1 }}
                  />
                </View>

                {geminiApiKey ? (
                  <Pressable onPress={handleRemoveGeminiKey} style={styles.removeKeyBtn}>
                    <Ionicons name="trash-outline" size={14} color="#DC2626" />
                    <Text style={styles.removeKeyBtnText}>Remove Saved API Key</Text>
                  </Pressable>
                ) : null}

                <Text style={styles.getApiKeyHelpText}>
                  Generate a free key at{' '}
                  <Text style={{ fontWeight: '700', color: EmeraldTokens.deepPine }}>
                    aistudio.google.com
                  </Text>
                </Text>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screenWrapper: {
    flex: 1,
    backgroundColor: EmeraldTokens.deepPine,
  },
  emeraldHeader: {
    backgroundColor: EmeraldTokens.deepPine,
    paddingTop: Platform.OS === 'ios' ? 52 : 44,
    paddingHorizontal: 20,
    paddingBottom: 22,
  },
  topNavRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  headerActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  headerSubtitle: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.72)',
    marginTop: 2,
    lineHeight: 18,
    marginBottom: 14,
  },

  langPillsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  langPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  langPillText: {
    fontSize: 12,
  },

  sheetContainer: {
    flex: 1,
    backgroundColor: EmeraldTokens.canvasLight,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 150,
  },

  // Engine Status Card
  engineCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: BlueTokens.borders,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    shadowColor: BlueTokens.darkNavy,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  engineLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  engineIconSquircle: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  engineTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: EmeraldTokens.textSlate,
  },
  engineSub: {
    fontSize: 11,
    color: EmeraldTokens.textMuted,
    marginTop: 2,
  },
  engineConfigBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F1F5F3',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  engineConfigBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: EmeraldTokens.deepPine,
  },

  // Agent Selector Grid
  agentSelectorSection: {
    marginBottom: 18,
  },
  agentSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingHorizontal: 2,
    gap: 8,
  },
  agentSectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: EmeraldTokens.textSlate,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  agentSectionLink: {
    fontSize: 11,
    fontWeight: '700',
    color: EmeraldTokens.deepPine,
    textDecorationLine: 'underline',
  },
  agentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  agentCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1.5,
    borderColor: BlueTokens.borders,
  },
  agentCardSelected: {
    borderColor: EmeraldTokens.deepPine,
    backgroundColor: '#F7FCF9',
  },
  agentCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  agentIconSquircle: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  agentBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  agentBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 0.3,
  },
  agentCardName: {
    fontSize: 13,
    fontWeight: '700',
    color: EmeraldTokens.textSlate,
  },
  agentCardModel: {
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: EmeraldTokens.textMuted,
    marginTop: 1,
    marginBottom: 4,
  },
  agentCardDesc: {
    fontSize: 11,
    lineHeight: 14,
    color: EmeraldTokens.textSlate,
    opacity: 0.8,
  },

  askCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: BlueTokens.borders,
    shadowColor: BlueTokens.darkNavy,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAF9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  textInput: {
    flex: 1,
    fontSize: 13,
    color: EmeraldTokens.textSlate,
  },

  sectionHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: EmeraldTokens.textSlate,
    marginBottom: 12,
    marginLeft: 4,
  },
  quickGrid: {
    gap: 8,
    marginBottom: 20,
  },
  quickChip: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: BlueTokens.borders,
  },
  quickChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: EmeraldTokens.textSlate,
    flex: 1,
  },

  thinkingBox: {
    padding: 20,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
  },
  thinkingText: {
    fontSize: 13,
    color: EmeraldTokens.textMuted,
  },

  answerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: BlueTokens.borders,
    shadowColor: BlueTokens.darkNavy,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
    marginBottom: 16,
  },
  answerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  miniIconSquircle: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  answerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: EmeraldTokens.textSlate,
  },
  answerBody: {
    fontSize: 14,
    lineHeight: 22,
    color: EmeraldTokens.textSlate,
    marginBottom: 14,
  },
  obsList: {
    backgroundColor: '#F8FAF9',
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  obsHeading: {
    fontSize: 11,
    fontWeight: '700',
    color: EmeraldTokens.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  obsItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  obsText: {
    fontSize: 12,
    color: EmeraldTokens.textSlate,
    flex: 1,
    lineHeight: 18,
  },

  // Wi-Fi Status & Notification Banners
  noWifiCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  noWifiHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  noWifiIconSquircle: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noWifiTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  noWifiTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#92400E',
  },
  noWifiBadge: {
    backgroundColor: '#FDE68A',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  noWifiBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B45309',
    letterSpacing: 0.5,
  },
  noWifiDesc: {
    fontSize: 12,
    lineHeight: 18,
    color: '#78350F',
  },
  noWifiActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(217, 119, 6, 0.15)',
  },
  noWifiBtnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FCD34D',
  },
  noWifiBtnSecondaryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
  },
  noWifiBtnGhost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  noWifiBtnGhostText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#B45309',
  },

  wifiConnectedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    marginBottom: 16,
    gap: 8,
  },
  wifiConnectedDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#16A34A',
  },
  wifiConnectedText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#166534',
  },
  wifiTestBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  wifiTestBtnText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#15803D',
    textDecorationLine: 'underline',
  },

  providerNoticeSquircle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  providerNoticeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  latencyTag: {
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: EmeraldTokens.textMuted,
    marginLeft: 2,
  },

  guardrailSquircle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F5F3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  guardrailSquircleText: {
    fontSize: 10,
    fontWeight: '600',
    color: EmeraldTokens.deepPine,
  },

  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: Platform.OS === 'ios' ? 40 : 28,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modalIconSquircle: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: EmeraldTokens.textSlate,
  },
  closeBtn: {
    padding: 4,
  },

  modalTabRow: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    padding: 3,
    marginBottom: 16,
    gap: 4,
  },
  modalTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 8,
  },
  modalTabBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  modalTabBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  modalTabBtnTextActive: {
    color: EmeraldTokens.deepPine,
    fontWeight: '700',
  },

  guardrailBanner: {
    backgroundColor: '#F0FDF4',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
    marginBottom: 16,
  },
  guardrailBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  guardrailBannerTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  guardrailBannerDesc: {
    fontSize: 11,
    lineHeight: 16,
    color: '#047857',
  },

  testFeedbackBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 8,
    marginBottom: 4,
  },
  testFeedbackText: {
    fontSize: 11,
    fontWeight: '600',
  },
  testFeedbackDetails: {
    fontSize: 10,
    color: '#065F46',
    fontWeight: '700',
    marginTop: 2,
  },

  modalActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  removeKeyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
    paddingVertical: 8,
  },
  removeKeyBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#DC2626',
  },
  getApiKeyHelpText: {
    fontSize: 11,
    textAlign: 'center',
    color: EmeraldTokens.textMuted,
    marginTop: 14,
  },
  vaultActiveBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 14,
  },
  vaultActiveText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  eyeToggleBtn: {
    position: 'absolute',
    right: 14,
    top: 36,
    padding: 6,
  },
  legalDisclaimerBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 14,
    padding: 12,
    marginTop: 18,
    marginBottom: 20,
  },
  legalDisclaimerText: {
    flex: 1,
    fontSize: 11,
    color: '#166534',
    lineHeight: 16,
  },
  legalDisclaimerLink: {
    fontWeight: '800',
    color: '#047857',
    textDecorationLine: 'underline',
  },
});
