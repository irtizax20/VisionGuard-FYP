/**
 * assistant.tsx
 *
 * "Aria" — the in-app eye care assistant.
 *
 * This is a fully offline MVP: an animated avatar with voice output, guided
 * replies and one-tap actions that deep-link into the app. It is deliberately
 * built on a rule engine so it works without API keys or network access.
 *
 * Upgrade path to a photoreal streaming avatar:
 *   - Swap <AssistantAvatar /> for a WebView streaming a Tavus / HeyGen / D-ID
 *     conversation URL (requires an API key and a small backend to create the
 *     conversation session).
 *   - Replace `buildReply()` with a call to Gemini / OpenAI, passing the same
 *     app context (screen time, fatigue, recent exercises) as system prompt.
 *   - Use expo-av / a speech-to-text module for voice input.
 */

import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRewards } from '../contexts/RewardsContext';
import { useScreenTime } from '../contexts/ScreenTimeContext';
import { useTheme } from '../hooks/useTheme';
import AssistantAvatar from '../components/AssistantAvatar';
import { AmbientBackdrop } from '../components/glass';
import { getGlassTokens } from '../constants/glass';

interface ActionLink {
  label: string;
  route: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: ActionLink;
}

const QUICK_PROMPTS = [
  { label: 'My eyes feel tired', text: 'My eyes feel tired and dry' },
  { label: 'Start a break', text: 'Start a break' },
  { label: 'Eye exercises', text: 'Show me eye exercises' },
  { label: 'Find a doctor', text: 'Find an eye doctor near me' },
  { label: 'My screen time', text: 'How much screen time have I had?' },
];

const GREETING =
  'Hi, I am Aria, your eye care assistant. I can guide a quick break, explain strain, or point you to care near you. What would you like to do?';

export default function AssistantScreen(): React.JSX.Element {
  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const { formattedTime } = useScreenTime();
  const { state } = useRewards();
  const glass = getGlassTokens(isDark, colors, isHighContrast);

  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'greeting', role: 'assistant', text: GREETING },
  ]);
  const [input, setInput] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [soundOn, setSoundOn] = useState(true);

  const scrollRef = useRef<ScrollView>(null);
  const idRef = useRef(0);

  const nextId = () => {
    idRef.current += 1;
    return `m${idRef.current}`;
  };

  const speak = useCallback(
    (text: string) => {
      if (!soundOn) return;
      Speech.stop();
      setSpeaking(true);
      Speech.speak(text, {
        rate: 0.94,
        pitch: 1.02,
        onDone: () => setSpeaking(false),
        onStopped: () => setSpeaking(false),
        onError: () => setSpeaking(false),
      });
    },
    [soundOn],
  );

  useEffect(() => {
    const timer = setTimeout(() => speak(GREETING), 700);
    return () => {
      clearTimeout(timer);
      Speech.stop();
    };
    // Greeting only once on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [messages]);

  const buildReply = useCallback(
    (raw: string): { text: string; action?: ActionLink } => {
      const q = raw.toLowerCase();

      if (/(tired|strain|hurt|sore|dry|burn|itch)/.test(q)) {
        return {
          text: 'That pattern usually points to digital eye strain. Look 20 feet away for 20 seconds, blink slowly ten times, and lower your screen brightness to match the room. If pain or vision changes persist, please see an eye care professional.',
          action: { label: 'Start a 20-20-20 reset', route: '/rest-break' },
        };
      }
      if (/(exercise|palming|workout|routine)/.test(q)) {
        return {
          text: 'Guided exercises are the fastest way to relax your focusing muscles. The full set takes about four minutes and covers palming, focus shifts and figure-8 tracking.',
          action: { label: 'Open eye exercises', route: '/eye-exercise' },
        };
      }
      if (/(doctor|clinic|hospital|ophthalm|specialist|near)/.test(q)) {
        return {
          text: 'I can show eye specialists near you with clinic names, timings, phone numbers and one-tap directions.',
          action: { label: 'Find nearby eye doctors', route: '/eye-doctors' },
        };
      }
      if (/(screen time|usage|hours|how long)/.test(q)) {
        return {
          text: `You have logged ${formattedTime} of screen time today. Try to keep focused sessions under 45 minutes and follow each one with a short distance break.`,
          action: { label: 'Open my report', route: '/report' },
        };
      }
      if (/(report|progress|trend|history)/.test(q)) {
        return {
          text: 'Your report combines screen time, blink behaviour and eye comfort trends so you can spot the days that strain your eyes most.',
          action: { label: 'View eye health report', route: '/report' },
        };
      }
      if (/(break|rest|pause|lock)/.test(q)) {
        return {
          text: 'A short break now protects your eyes later. I can start a guided 20-second reset, or you can run the full exercise routine.',
          action: { label: 'Start a reset', route: '/rest-break' },
        };
      }
      if (/(point|reward|streak|score)/.test(q)) {
        return {
          text: `You have ${state.points} care points and a ${state.streak}-day streak. Completing exercises, blink checks and breaks earns more points each day.`,
          action: { label: 'Open care activities', route: '/activities' },
        };
      }
      if (/(hi|hello|hey|salam|assalam)/.test(q)) {
        return {
          text: 'Hello. I am here to help you protect your eyes. Would you like a quick break, a blink check, or a summary of your screen time?',
        };
      }
      return {
        text: 'I can help with eye strain, guided exercises, blink and distance checks, screen time, reports and nearby eye doctors. Tell me what you are feeling, or pick one of the suggestions below.',
      };
    },
    [formattedTime, state.points, state.streak],
  );

  const send = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      const userMessage: ChatMessage = { id: nextId(), role: 'user', text: trimmed };
      const reply = buildReply(trimmed);
      const assistantMessage: ChatMessage = {
        id: nextId(),
        role: 'assistant',
        text: reply.text,
        action: reply.action,
      };

      setMessages(prev => [...prev, userMessage, assistantMessage]);
      setInput('');
      speak(reply.text);
    },
    [buildReply, speak],
  );

  const toggleSound = () => {
    setSoundOn(prev => {
      if (prev) Speech.stop();
      return !prev;
    });
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientBackdrop />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
            accessibilityLabel="Go back"
          >
            <Ionicons name="arrow-back" size={20} color={colors.text} />
          </TouchableOpacity>
          <View style={styles.headerText}>
            <Text style={[styles.headerTitle, { color: colors.text, fontSize: fonts.large }]}>
              Aria
            </Text>
            <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
              Eye care assistant
            </Text>
          </View>
          <TouchableOpacity
            onPress={toggleSound}
            style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
            accessibilityLabel={soundOn ? 'Mute assistant' : 'Unmute assistant'}
          >
            <Ionicons
              name={soundOn ? 'volume-high-outline' : 'volume-mute-outline'}
              size={20}
              color={soundOn ? colors.primary : colors.textSecondary}
            />
          </TouchableOpacity>
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.messagesContent}
          showsVerticalScrollIndicator={false}
        >
          <View
            style={[
              styles.heroCard,
              { backgroundColor: glass.fillStrong, borderColor: glass.border },
            ]}
          >
            <View style={{ marginBottom: 14 }}>
              <AssistantAvatar speaking={speaking} colors={colors} />
            </View>
            <Text style={[styles.heroTitle, { color: colors.text, fontSize: fonts.xlarge }]}>
              {speaking ? 'Aria is speaking' : 'How can I help your eyes?'}
            </Text>
            <Text style={[styles.heroSubtitle, { color: colors.textSecondary }]}>
              Ask about strain, breaks, exercises, screen time or care near you.
            </Text>
          </View>

          {messages.map(message => (
            <View
              key={message.id}
              style={[
                styles.bubbleRow,
                message.role === 'user' ? styles.bubbleRowUser : styles.bubbleRowAssistant,
              ]}
            >
              <View
                style={[
                  styles.bubble,
                  message.role === 'user'
                    ? { backgroundColor: colors.primary, borderColor: colors.primary }
                    : { backgroundColor: glass.fillStrong, borderColor: glass.border },
                ]}
              >
                <Text
                  style={[
                    styles.bubbleText,
                    {
                      color:
                        message.role === 'user' ? colors.textOnPrimary : colors.text,
                    },
                  ]}
                >
                  {message.text}
                </Text>
                {message.action && (
                  <TouchableOpacity
                    onPress={() => router.push(message.action!.route as never)}
                    style={[styles.actionChip, { borderColor: colors.primary }]}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.actionChipText, { color: colors.primary }]}>
                      {message.action.label}
                    </Text>
                    <Ionicons name="arrow-forward" size={13} color={colors.primary} />
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))}

          <View style={styles.quickPrompts}>
            {QUICK_PROMPTS.map(prompt => (
              <TouchableOpacity
                key={prompt.label}
                onPress={() => send(prompt.text)}
                style={[
                  styles.quickChip,
                  { backgroundColor: glass.fillStrong, borderColor: glass.border },
                ]}
                activeOpacity={0.8}
              >
                <Text style={[styles.quickChipText, { color: colors.text }]}>
                  {prompt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.disclaimer, { color: colors.textSecondary }]}>
            Aria offers general eye comfort guidance and is not a medical diagnosis.
          </Text>
        </ScrollView>

        <View
          style={[
            styles.inputBar,
            {
              backgroundColor: glass.fillStrong,
              borderTopColor: glass.border,
            },
          ]}
        >
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask Aria anything about your eyes…"
            placeholderTextColor={colors.textSecondary}
            style={[
              styles.input,
              {
                backgroundColor: glass.fill,
                borderColor: glass.border,
                color: colors.text,
              },
            ]}
            returnKeyType="send"
            multiline
            onSubmitEditing={() => send(input)}
          />
          <TouchableOpacity
            onPress={() => send(input)}
            disabled={!input.trim()}
            style={[
              styles.sendButton,
              {
                backgroundColor: input.trim() ? colors.primary : colors.skeleton,
              },
            ]}
            accessibilityLabel="Send message"
          >
            <Ionicons
              name="arrow-up"
              size={18}
              color={input.trim() ? colors.textOnPrimary : colors.textSecondary}
            />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  headerText: { flex: 1 },
  headerTitle: { fontWeight: '700' },
  headerSubtitle: { fontSize: 12, marginTop: 1 },
  messagesContent: { padding: 16, paddingBottom: 20 },
  heroCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 22,
    paddingHorizontal: 20,
    alignItems: 'center',
    marginBottom: 20,
  },
  heroTitle: { fontWeight: '800', textAlign: 'center', marginBottom: 6 },
  heroSubtitle: { fontSize: 13, textAlign: 'center', lineHeight: 19, maxWidth: 280 },
  bubbleRow: { marginBottom: 10, flexDirection: 'row' },
  bubbleRowUser: { justifyContent: 'flex-end' },
  bubbleRowAssistant: { justifyContent: 'flex-start' },
  bubble: {
    maxWidth: '88%',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  bubbleText: { fontSize: 14, lineHeight: 20 },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 10,
  },
  actionChipText: { fontSize: 12, fontWeight: '700' },
  quickPrompts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  quickChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quickChipText: { fontSize: 12, fontWeight: '600' },
  disclaimer: { fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 18 },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 10 : 12,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    fontSize: 14,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
