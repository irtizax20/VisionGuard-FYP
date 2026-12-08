import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Returns true when the OS asks apps to reduce transparency. iOS exposes this
 * directly; Android returns false, so the app's own high-contrast setting is the
 * other fallback.
 */
export function useReduceTransparency(): boolean {
  const [reduce, setReduce] = useState(false);

  useEffect(() => {
    let mounted = true;
    try {
      const result = AccessibilityInfo.isReduceTransparencyEnabled?.();
      if (result && typeof result.then === 'function') {
        result
          .then((value) => {
            if (mounted) setReduce(Boolean(value));
          })
          .catch(() => {});
      }
    } catch {
      // Older platforms do not expose the API.
    }
    return () => {
      mounted = false;
    };
  }, []);

  return reduce;
}
