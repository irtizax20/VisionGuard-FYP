/**
 * ExerciseGuide.tsx
 *
 * Shared definitions and animated guides for the guided eye exercises.
 * The guides are built with the Animated API and Ionicons only, so they stay
 * crisp on every screen density and never depend on emoji fonts.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

export interface ExerciseDef {
  id: number;
  name: string;
  duration: number; // seconds
  shortDescription: string;
  instruction: string;
  speechCue: string;
  icon: keyof typeof Ionicons.glyphMap;
  focus: string;
}

export const EXERCISES: ExerciseDef[] = [
  {
    id: 1,
    name: 'Palming',
    duration: 30,
    shortDescription: 'Warm your palms and rest your eyes in complete darkness.',
    instruction:
      'Rub your hands together to generate warmth, then cup them gently over your closed eyes without pressing on the eyelids.',
    speechCue:
      'Rub your palms together and place them gently over your closed eyes. Feel the warmth and let your shoulders drop.',
    icon: 'hand-left-outline',
    focus: 'Relieves tired eyes',
  },
  {
    id: 2,
    name: 'Blinking burst',
    duration: 20,
    shortDescription: 'Restore your natural tear film with deliberate blinks.',
    instruction:
      'Blink fully and slowly for a few seconds, then rest. Repeat until the timer ends. Keep the blinks gentle, not squeezed.',
    speechCue:
      'Blink slowly and completely. Keep blinking gently to refresh the tear film on your eyes.',
    icon: 'eye-outline',
    focus: 'Rewets dry eyes',
  },
  {
    id: 3,
    name: 'Near-far focus',
    duration: 40,
    shortDescription: 'Train the focusing muscle to switch distance smoothly.',
    instruction:
      'Hold the phone at arm\'s length and watch the dot. Slowly bring the phone closer until the dot is large, then move it back until the dot is small. Repeat slowly.',
    speechCue:
      'Hold the phone in front of you. Slowly move it closer, then farther away, and let your eyes refocus each time.',
    icon: 'scan-outline',
    focus: 'Eases focus lock',
  },
  {
    id: 4,
    name: 'Figure-8 tracking',
    duration: 25,
    shortDescription: 'Smooth eye movement without moving your head.',
    instruction:
      'Keep your head completely still and trace the figure-eight path with your eyes only. Move slowly and smoothly.',
    speechCue:
      'Trace the figure eight with your eyes. Keep your head still and your movements smooth.',
    icon: 'infinite-outline',
    focus: 'Improves eye mobility',
  },
  {
    id: 5,
    name: 'Eye rolling',
    duration: 20,
    shortDescription: 'Release tension around the eyes with slow circles.',
    instruction:
      'Roll your eyes in a slow full circle, following the arrow. Reverse direction halfway through the timer.',
    speechCue:
      'Slowly roll your eyes in a full circle. Keep it gentle, then reverse direction.',
    icon: 'sync-outline',
    focus: 'Releases eye strain',
  },
  {
    id: 6,
    name: '20-20-20 reset',
    duration: 20,
    shortDescription: 'The classic screen break for every 20 minutes of focus.',
    instruction:
      'Look away from every screen at an object at least 20 feet away. Keep your gaze soft and blink normally.',
    speechCue:
      'Look away from your screen. Focus on something at least twenty feet away.',
    icon: 'timer-outline',
    focus: 'Resets screen strain',
  },
  {
    id: 7,
    name: 'Palming meditation',
    duration: 60,
    shortDescription: 'A longer guided breathing break for heavy screen days.',
    instruction:
      'Close your eyes and cover them with your palms. Breathe in for four counts, hold for four, and out for six.',
    speechCue:
      'Close your eyes and cover them with your palms. Breathe in slowly and let the breath out.',
    icon: 'leaf-outline',
    focus: 'Calms the visual system',
  },
];

export function findExercise(id: number): ExerciseDef | undefined {
  return EXERCISES.find(exercise => exercise.id === id);
}

interface GuideProps {
  color: string;
  muted: string;
  timeLeft?: number;
}

function PalmingGuide({ color }: GuideProps): React.JSX.Element {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, {
          toValue: 1,
          duration: 2200,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
        Animated.timing(anim, {
          toValue: 0,
          duration: 2200,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  const leftX = anim.interpolate({ inputRange: [0, 1], outputRange: [-58, -12] });
  const rightX = anim.interpolate({ inputRange: [0, 1], outputRange: [58, 12] });

  return (
    <View style={guideStyles.container}>
      <Animated.View style={{ transform: [{ translateX: leftX }] }}>
        <Ionicons name="hand-left-outline" size={58} color={color} />
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: rightX }] }}>
        <Ionicons name="hand-right-outline" size={58} color={color} />
      </Animated.View>
    </View>
  );
}

function BlinkingGuide({ color }: GuideProps): React.JSX.Element {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.12, duration: 120, useNativeDriver: true }),
        Animated.delay(120),
        Animated.timing(opacity, { toValue: 1, duration: 140, useNativeDriver: true }),
        Animated.delay(1600),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <View style={guideStyles.container}>
      <Animated.View style={{ opacity }}>
        <Ionicons name="eye-outline" size={76} color={color} />
      </Animated.View>
    </View>
  );
}

function NearFarGuide({ color }: GuideProps): React.JSX.Element {
  const scale = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, {
          toValue: 1.5,
          duration: 2000,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
        Animated.timing(scale, {
          toValue: 0.35,
          duration: 2000,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [scale]);

  return (
    <View style={guideStyles.container}>
      <Animated.View
        style={[guideStyles.dot, { backgroundColor: color, transform: [{ scale }] }]}
      />
    </View>
  );
}

function Figure8Guide({ color }: GuideProps): React.JSX.Element {
  const t = useRef(new Animated.Value(0)).current;

  const animX = t.interpolate({
    inputRange: [0, 0.25, 0.5, 0.75, 1],
    outputRange: [0, 66, 0, -66, 0],
  });
  const animY = t.interpolate({
    inputRange: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1],
    outputRange: [0, -42, 0, 42, 0, -42, 0, 42, 0],
  });

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(t, {
        toValue: 1,
        duration: 3200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [t]);

  return (
    <View style={guideStyles.container}>
      <Animated.View
        style={[
          guideStyles.dot,
          { backgroundColor: color, transform: [{ translateX: animX }, { translateY: animY }] },
        ]}
      />
    </View>
  );
}

function EyeRollingGuide({ color }: GuideProps): React.JSX.Element {
  const rotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 2600,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [rotation]);

  const rotate = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <View style={guideStyles.container}>
      <Animated.View style={{ transform: [{ rotate }] }}>
        <Ionicons name="sync-outline" size={74} color={color} />
      </Animated.View>
    </View>
  );
}

function TwentyGuide({ color, muted, timeLeft }: GuideProps): React.JSX.Element {
  const ring = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(ring, {
        toValue: 1,
        duration: 2200,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [ring]);

  const scale = ring.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.9] });
  const opacity = ring.interpolate({ inputRange: [0, 1], outputRange: [0.85, 0] });

  return (
    <View style={guideStyles.container}>
      <Animated.View
        style={[
          guideStyles.ring,
          { borderColor: color, transform: [{ scale }], opacity },
        ]}
      />
      <Ionicons name="eye-off-outline" size={40} color={color} />
      <Text style={[guideStyles.caption, { color: muted }]}>Look 20 feet away</Text>
      {typeof timeLeft === 'number' && (
        <Text style={[guideStyles.countdown, { color }]}>{timeLeft}s</Text>
      )}
    </View>
  );
}

function PalmingMeditationGuide({ color, muted }: GuideProps): React.JSX.Element {
  const breath = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, {
          toValue: 1.5,
          duration: 4000,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
        Animated.timing(breath, {
          toValue: 1,
          duration: 4000,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.ease),
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breath]);

  return (
    <View style={guideStyles.container}>
      <Animated.View
        style={[guideStyles.breathHalo, { borderColor: color, transform: [{ scale: breath }] }]}
      >
        <Ionicons name="leaf-outline" size={34} color={color} />
      </Animated.View>
      <Text style={[guideStyles.caption, { color: muted }]}>Breathe slowly</Text>
    </View>
  );
}

export function ExerciseGuide({
  exerciseId,
  color,
  muted,
  timeLeft,
}: {
  exerciseId: number;
  color: string;
  muted: string;
  timeLeft?: number;
}): React.JSX.Element {
  const props: GuideProps = { color, muted, timeLeft };
  switch (exerciseId) {
    case 1:
      return <PalmingGuide {...props} />;
    case 2:
      return <BlinkingGuide {...props} />;
    case 3:
      return <NearFarGuide {...props} />;
    case 4:
      return <Figure8Guide {...props} />;
    case 5:
      return <EyeRollingGuide {...props} />;
    case 6:
      return <TwentyGuide {...props} />;
    case 7:
      return <PalmingMeditationGuide {...props} />;
    default:
      return <PalmingGuide {...props} />;
  }
}

const guideStyles = StyleSheet.create({
  container: {
    height: 160,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  ring: {
    position: 'absolute',
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 2,
  },
  caption: { fontSize: 13, fontWeight: '600', marginTop: 10 },
  countdown: { fontSize: 18, fontWeight: '800', marginTop: 4 },
  breathHalo: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
