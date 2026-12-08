import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ProtectedRoute from '../../components/ProtectedRoute';
import { HapticTab } from '../../components/HapticTab';
import TabBarBackground from '../../components/ui/TabBarBackground';
import { getGlassTokens } from '../../constants/glass';
import { useTheme } from '../../hooks/useTheme';
import { useState, useEffect } from 'react';
import { auth, db } from '../../firebase/firebaseConfig';
import { doc, getDoc } from 'firebase/firestore';

const TAB_BAR_CONTENT_HEIGHT = 64;
const TAB_BAR_RADIUS = 28;

export default function TabLayout() {
  const { colors, isDark, isHighContrast } = useTheme();
  const insets = useSafeAreaInsets();
  const [isParent, setIsParent] = useState(false);
  const glass = getGlassTokens(isDark, colors, isHighContrast);

  useEffect(() => {
    const checkUserRole = async () => {
      const user = auth.currentUser;
      if (user) {
        try {
          const userDoc = await getDoc(doc(db, 'user', user.uid));
          if (userDoc.exists()) {
            const data = userDoc.data();
            // Show the parent dashboard for adult categories.
            if (
              data.category &&
              (data.category === '16-40' ||
                data.category === '40+' ||
                data.category === 'adult' ||
                data.category === 'old')
            ) {
              setIsParent(true);
            }
          }
        } catch (e) {
          console.log('Error fetching role:', e);
        }
      }
    };
    checkUserRole();
  }, []);

  return (
    <ProtectedRoute>
      <Tabs
        screenOptions={({ route }) => ({
          headerShown: true,
          headerTitleAlign: 'center',
          headerShadowVisible: false,
          headerStyle: {
            backgroundColor: 'transparent',
          },
          headerBackground: () => (
            <LinearGradient
              colors={glass.headerGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[
                StyleSheet.absoluteFill,
                {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: colors.border,
                },
              ]}
            />
          ),
          headerTitleStyle: {
            color: colors.text,
            fontSize: 17,
            fontWeight: '700',
            letterSpacing: -0.2,
          },
          headerTintColor: colors.text,

          // A floating glass pill that still sits in the layout flow, so no
          // screen content is hidden behind it. Safe-area maths stay here.
          tabBarStyle: {
            height: TAB_BAR_CONTENT_HEIGHT,
            marginHorizontal: 16,
            marginBottom: Math.max(insets.bottom, 8),
            paddingTop: 6,
            paddingBottom: 6,
            borderRadius: TAB_BAR_RADIUS,
            backgroundColor: 'transparent',
            borderTopWidth: 0,
            borderWidth: 0,
            elevation: 0,
            shadowColor: colors.shadow,
            shadowOpacity: isDark ? 0.35 : 0.1,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 8 },
          },
          tabBarBackground: () => <TabBarBackground />,
          tabBarButton: (props) => <HapticTab {...props} />,
          tabBarItemStyle: {
            height: TAB_BAR_CONTENT_HEIGHT - 12,
            paddingVertical: 0,
          },
          tabBarLabelStyle: {
            fontSize: 10.5,
            fontWeight: '600',
            letterSpacing: 0.1,
            marginTop: 1,
          },
          tabBarIconStyle: {
            marginTop: 0,
          },

          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors.textSecondary,

          tabBarIcon: ({ color, focused }) => {
            let iconName: keyof typeof Ionicons.glyphMap = 'ellipse';

            if (route.name === 'Main') {
              iconName = focused ? 'home' : 'home-outline';
            } else if (route.name === 'report') {
              iconName = focused ? 'stats-chart' : 'stats-chart-outline';
            } else if (route.name === 'Setting') {
              iconName = focused ? 'settings' : 'settings-outline';
            } else if (route.name === 'ParentDashboard') {
              iconName = focused ? 'people' : 'people-outline';
            }

            return (
              <View
                style={[
                  styles.iconPill,
                  { backgroundColor: focused ? colors.primarySoft : 'transparent' },
                ]}
              >
                <Ionicons name={iconName} size={21} color={color} />
              </View>
            );
          },
        })}
      >
        <Tabs.Screen
          name="Main"
          options={{
            title: 'Home',
            headerTitle: 'VisionGuard',
          }}
        />
        <Tabs.Screen
          name="report"
          options={{
            title: 'Reports',
            headerTitle: 'Eye health reports',
          }}
        />
        <Tabs.Screen
          name="Setting"
          options={{
            title: 'Settings',
            headerTitle: 'Settings',
          }}
        />
        <Tabs.Screen
          name="ParentDashboard"
          options={{
            title: 'Parent',
            headerTitle: 'Parent dashboard',
            href: isParent ? ('/ParentDashboard' as any) : null,
          }}
        />
      </Tabs>
    </ProtectedRoute>
  );
}

const styles = StyleSheet.create({
  iconPill: {
    width: 44,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
