import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

type StarSpec = {
  id: number;
  leftPct: `${number}%`;
  topPct: `${number}%`;
  size: number;
  duration: number;
  delay: number;
  peakOpacity: number;
};

// Deterministic constellation matching Park Rater TCG's subtle golden 4-point sparkles
const STARS: StarSpec[] = [
  { id: 1, leftPct: '7%', topPct: '6%', size: 11, duration: 3600, delay: 0, peakOpacity: 0.55 },
  { id: 2, leftPct: '86%', topPct: '9%', size: 15, duration: 4800, delay: 900, peakOpacity: 0.6 },
  { id: 3, leftPct: '44%', topPct: '13%', size: 8, duration: 4100, delay: 1700, peakOpacity: 0.42 },
  { id: 4, leftPct: '93%', topPct: '21%', size: 10, duration: 5200, delay: 400, peakOpacity: 0.48 },
  { id: 5, leftPct: '14%', topPct: '25%', size: 14, duration: 4400, delay: 2300, peakOpacity: 0.58 },
  { id: 6, leftPct: '69%', topPct: '28%', size: 9, duration: 3900, delay: 1100, peakOpacity: 0.45 },
  { id: 7, leftPct: '4%', topPct: '38%', size: 12, duration: 5600, delay: 2900, peakOpacity: 0.5 },
  { id: 8, leftPct: '91%', topPct: '42%', size: 16, duration: 4200, delay: 600, peakOpacity: 0.62 },
  { id: 9, leftPct: '31%', topPct: '47%', size: 8, duration: 4700, delay: 1900, peakOpacity: 0.38 },
  { id: 10, leftPct: '79%', topPct: '52%', size: 13, duration: 3500, delay: 2600, peakOpacity: 0.55 },
  { id: 11, leftPct: '11%', topPct: '59%', size: 10, duration: 5100, delay: 1300, peakOpacity: 0.48 },
  { id: 12, leftPct: '56%', topPct: '63%', size: 9, duration: 4300, delay: 3200, peakOpacity: 0.4 },
  { id: 13, leftPct: '94%', topPct: '67%', size: 12, duration: 3800, delay: 800, peakOpacity: 0.56 },
  { id: 14, leftPct: '21%', topPct: '74%', size: 15, duration: 5400, delay: 2100, peakOpacity: 0.58 },
  { id: 15, leftPct: '83%', topPct: '78%', size: 10, duration: 4000, delay: 1500, peakOpacity: 0.5 },
  { id: 16, leftPct: '6%', topPct: '84%', size: 13, duration: 4600, delay: 3500, peakOpacity: 0.54 },
  { id: 17, leftPct: '62%', topPct: '88%', size: 11, duration: 3700, delay: 500, peakOpacity: 0.46 },
  { id: 18, leftPct: '90%', topPct: '92%', size: 14, duration: 4900, delay: 2400, peakOpacity: 0.6 },
  { id: 19, leftPct: '37%', topPct: '95%', size: 9, duration: 4500, delay: 1200, peakOpacity: 0.42 },
  { id: 20, leftPct: '26%', topPct: '18%', size: 7, duration: 3400, delay: 2800, peakOpacity: 0.38 },
];

function TwinklingStar({ star }: { star: StarSpec }) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let anim: Animated.CompositeAnimation | null = null;
    const timeout = setTimeout(() => {
      anim = Animated.loop(
        Animated.sequence([
          Animated.timing(progress, {
            toValue: 1,
            duration: star.duration / 2,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(progress, {
            toValue: 0,
            duration: star.duration / 2,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ]),
      );
      anim.start();
    }, star.delay);

    return () => {
      clearTimeout(timeout);
      anim?.stop();
    };
  }, [progress, star.delay, star.duration]);

  const opacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.06, star.peakOpacity],
  });

  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.8, 1.15],
  });

  return (
    <Animated.View
      style={[
        styles.star,
        {
          left: star.leftPct,
          top: star.topPct,
          opacity,
          transform: [{ scale }],
        },
      ]}>
      <Svg width={star.size} height={star.size} viewBox="0 0 24 24">
        <Path
          fill="#E2C255"
          d="M12 1.5C13.1 8.4 15.6 10.9 22.5 12C15.6 13.1 13.1 15.6 12 22.5C10.9 15.6 8.4 13.1 1.5 12C8.4 10.9 10.9 8.4 12 1.5Z"
        />
      </Svg>
    </Animated.View>
  );
}

export default function ParkStarfieldBackground() {
  return (
    <View pointerEvents="none" style={styles.backdrop}>
      {STARS.map(star => (
        <TwinklingStar key={star.id} star={star} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#2C070F',
    overflow: 'hidden',
  },
  star: {
    position: 'absolute',
  },
});
