/**
 * AssistantAvatar.tsx
 *
 * A small, fully native animated character for Aria. It breathes, sways,
 * blinks and moves its mouth while speaking, so the assistant reads as a
 * present character rather than a static icon. Everything is drawn with plain
 * Views and the Animated API: no emoji, images or network dependency.
 *
 * To upgrade to a photoreal streaming avatar later, replace this component
 * with a WebView pointed at a Tavus / HeyGen / D-ID conversation URL.
 */

import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useTheme } from '../hooks/useTheme';

interface Props {
  speaking?: boolean;
  /** Adds a slow listening pulse without moving the mouth. */
  listening?: boolean;
  size?: number;
  colors?: ReturnType<typeof useTheme>['colors'];
}

const SKIN = '#F0C6A4';
const SKIN_SHADOW = '#DCA982';
const HAIR = '#26363C';
const SCLERA = '#FFFFFF';
const IRIS = '#3E6570';
const PUPIL = '#122027';
const LIP = '#B96A5B';
const BLUSH = 'rgba(214, 122, 108, 0.22)';

export default function AssistantAvatar({
  speaking = false,
  listening = false,
  size = 100,
  colors: providedColors,
}: Props): React.JSX.Element {
  const theme = useTheme();
  const colors = providedColors ?? theme.colors;

  const blink = useRef(new Animated.Value(1)).current;
  const mouth = useRef(new Animated.Value(0.35)).current;
  const breathe = useRef(new Animated.Value(0)).current;
  const sway = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;

  // Breathing + gentle head sway make the avatar feel alive at rest.
  useEffect(() => {
    const breathing = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, {
          toValue: 1,
          duration: 2200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(breathe, {
          toValue: 0,
          duration: 2200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    const swaying = Animated.loop(
      Animated.sequence([
        Animated.timing(sway, {
          toValue: 1,
          duration: 3400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(sway, {
          toValue: -1,
          duration: 3400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    breathing.start();
    swaying.start();
    return () => {
      breathing.stop();
      swaying.stop();
    };
  }, [breathe, sway]);

  // Blink twice quickly, then rest. The pause keeps it from looking mechanical.
  useEffect(() => {
    const close = () =>
      Animated.timing(blink, {
        toValue: 0.06,
        duration: 80,
        useNativeDriver: true,
      });
    const open = () =>
      Animated.timing(blink, {
        toValue: 1,
        duration: 120,
        useNativeDriver: true,
      });

    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(3200),
        close(),
        open(),
        Animated.delay(180),
        close(),
        open(),
        Animated.delay(2400),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [blink]);

  // Mouth motion while speaking.
  useEffect(() => {
    if (!speaking) {
      mouth.stopAnimation();
      Animated.timing(mouth, {
        toValue: 0.35,
        duration: 180,
        useNativeDriver: true,
      }).start();
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(mouth, {
          toValue: 1.45,
          duration: 150,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(mouth, {
          toValue: 0.3,
          duration: 170,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(mouth, {
          toValue: 1.1,
          duration: 130,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(mouth, {
          toValue: 0.35,
          duration: 190,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [speaking, mouth]);

  // Presence pulse when speaking or listening.
  useEffect(() => {
    if (!speaking && !listening) {
      pulse.stopAnimation();
      Animated.timing(pulse, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }).start();
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 900,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [speaking, listening, pulse]);

  const halo = Math.round(size * 1.28);
  const eyeWidth = Math.max(12, Math.round(size * 0.17));
  const eyeHeight = Math.max(9, Math.round(size * 0.12));
  const irisSize = Math.max(6, Math.round(size * 0.075));
  const pupilSize = Math.max(3, Math.round(size * 0.034));
  const mouthWidth = Math.max(14, Math.round(size * 0.24));
  const mouthHeight = Math.max(4, Math.round(size * 0.065));
  const browWidth = Math.max(9, Math.round(size * 0.12));

  const breatheScale = breathe.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.025],
  });
  const headTilt = sway.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-1.6deg', '1.6deg'],
  });
  const pulseScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.08],
  });
  const pulseOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.18, 0.55],
  });

  return (
    <View
      style={[
        styles.stage,
        { width: halo, height: halo, borderRadius: halo / 2 },
      ]}
    >
      {/* Presence ring */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.presenceRing,
          {
            width: halo,
            height: halo,
            borderRadius: halo / 2,
            borderColor: colors.primary,
            opacity: pulseOpacity,
            transform: [{ scale: pulseScale }],
          },
        ]}
      />

      <Animated.View
        style={{
          transform: [
            { scale: breatheScale },
            { rotate: headTilt },
          ],
        }}
      >
        <View
          style={[
            styles.face,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: SKIN,
              borderColor: colors.border,
            },
          ]}
        >
          {/* Hair */}
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: Math.round(size * 0.3),
              backgroundColor: HAIR,
              borderBottomLeftRadius: Math.round(size * 0.22),
              borderBottomRightRadius: Math.round(size * 0.22),
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: Math.round(size * 0.18),
              left: Math.round(size * 0.04),
              width: Math.round(size * 0.18),
              height: Math.round(size * 0.22),
              borderRadius: Math.round(size * 0.09),
              backgroundColor: HAIR,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: Math.round(size * 0.18),
              right: Math.round(size * 0.04),
              width: Math.round(size * 0.18),
              height: Math.round(size * 0.22),
              borderRadius: Math.round(size * 0.09),
              backgroundColor: HAIR,
            }}
          />

          {/* Brows */}
          <View
            style={{
              flexDirection: 'row',
              gap: Math.round(size * 0.2),
              marginTop: Math.round(size * 0.36),
            }}
          >
            <View
              style={{
                width: browWidth,
                height: Math.max(2, Math.round(size * 0.02)),
                borderRadius: 2,
                backgroundColor: HAIR,
              }}
            />
            <View
              style={{
                width: browWidth,
                height: Math.max(2, Math.round(size * 0.02)),
                borderRadius: 2,
                backgroundColor: HAIR,
              }}
            />
          </View>

          {/* Eyes */}
          <View
            style={{
              flexDirection: 'row',
              gap: Math.round(size * 0.2),
              marginTop: Math.round(size * 0.035),
            }}
          >
            {[0, 1].map(index => (
              <Animated.View
                key={`eye-${index}`}
                style={{
                  width: eyeWidth,
                  height: eyeHeight,
                  borderRadius: eyeHeight / 2,
                  backgroundColor: SCLERA,
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  transform: [{ scaleY: blink }],
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: 'rgba(38, 54, 60, 0.18)',
                }}
              >
                <View
                  style={{
                    width: irisSize,
                    height: irisSize,
                    borderRadius: irisSize / 2,
                    backgroundColor: IRIS,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <View
                    style={{
                      width: pupilSize,
                      height: pupilSize,
                      borderRadius: pupilSize / 2,
                      backgroundColor: PUPIL,
                    }}
                  />
                </View>
              </Animated.View>
            ))}
          </View>

          {/* Nose */}
          <View
            style={{
              width: Math.max(2, Math.round(size * 0.025)),
              height: Math.max(4, Math.round(size * 0.055)),
              borderRadius: 2,
              backgroundColor: SKIN_SHADOW,
              marginTop: Math.round(size * 0.04),
            }}
          />

          {/* Mouth */}
          <Animated.View
            style={{
              width: mouthWidth,
              height: mouthHeight,
              borderRadius: mouthHeight / 2,
              backgroundColor: LIP,
              marginTop: Math.round(size * 0.045),
              transform: [{ scaleY: mouth }],
            }}
          />

          {/* Blush */}
          <View
            style={{
              position: 'absolute',
              top: Math.round(size * 0.58),
              left: Math.round(size * 0.12),
              width: Math.round(size * 0.12),
              height: Math.round(size * 0.07),
              borderRadius: Math.round(size * 0.035),
              backgroundColor: BLUSH,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: Math.round(size * 0.58),
              right: Math.round(size * 0.12),
              width: Math.round(size * 0.12),
              height: Math.round(size * 0.07),
              borderRadius: Math.round(size * 0.035),
              backgroundColor: BLUSH,
            }}
          />
        </View>
      </Animated.View>

      {/* Collar keeps the character grounded inside the halo */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          bottom: Math.round(halo * 0.045),
          width: Math.round(size * 0.62),
          height: Math.round(size * 0.18),
          borderTopLeftRadius: Math.round(size * 0.24),
          borderTopRightRadius: Math.round(size * 0.24),
          borderBottomLeftRadius: Math.round(size * 0.08),
          borderBottomRightRadius: Math.round(size * 0.08),
          backgroundColor: colors.primary,
          opacity: 0.9,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15, 118, 110, 0.08)',
    overflow: 'hidden',
  },
  presenceRing: {
    position: 'absolute',
    borderWidth: 2,
  },
  face: {
    borderWidth: 1,
    alignItems: 'center',
    overflow: 'hidden',
  },
});
