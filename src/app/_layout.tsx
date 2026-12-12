import {
  BarlowCondensed_500Medium,
  BarlowCondensed_600SemiBold,
  BarlowCondensed_700Bold,
  useFonts,
} from '@expo-google-fonts/barlow-condensed';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { caps } from '@/components/panel';
import { boot } from '@/lib/boot';
import { setupNotifications } from '@/lib/notifications';
import { useApp } from '@/lib/store';
import { C } from '@/theme';

SplashScreen.preventAutoHideAsync();

// Modals (pair, profile) always sit on top of the tabs, even when deep-linked.
export const unstable_settings = { anchor: '(tabs)' };

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: C.bg, card: C.bg, primary: C.text, border: C.line },
};

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ BarlowCondensed_500Medium, BarlowCondensed_600SemiBold, BarlowCondensed_700Bold });
  const booted = useApp((s) => s.booted);
  const onboarding = useApp((s) => s.mode === 'onboarding');

  useEffect(() => {
    boot();
  }, []);

  const ready = fontsLoaded && booted;
  useEffect(() => {
    if (!ready) return;
    SplashScreen.hideAsync();
    setupNotifications();
  }, [ready]);
  if (!ready) return null;

  const detail = {
    headerShown: true,
    headerTransparent: true,
    headerTitle: '',
    headerBackButtonDisplayMode: 'minimal' as const,
    headerTintColor: C.text,
  };

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: C.bg }}>
    <ThemeProvider value={theme}>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg } }}>
        <Stack.Protected guard={onboarding}>
          <Stack.Screen name="welcome" />
        </Stack.Protected>
        <Stack.Protected guard={!onboarding}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="recovery" options={detail} />
          <Stack.Screen name="strain" options={detail} />
          <Stack.Screen name="activity" options={detail} />
          <Stack.Screen name="sleep" options={detail} />
          <Stack.Screen name="sleep-edit" options={detail} />
          <Stack.Screen name="stress" options={detail} />
          <Stack.Screen name="trends" options={detail} />
          <Stack.Screen name="journal/index" options={detail} />
          <Stack.Screen name="journal/log" options={detail} />
          <Stack.Screen name="journal/day" options={detail} />
          <Stack.Screen name="journal/insights" options={detail} />
          <Stack.Screen name="journal/behavior" options={detail} />
          <Stack.Screen name="journal/customize" options={detail} />
          <Stack.Screen name="journal/custom" options={detail} />
          <Stack.Screen name="alarm" options={detail} />
          <Stack.Screen name="notifications" options={detail} />
          <Stack.Screen name="health" options={detail} />
          <Stack.Screen name="breathe" options={detail} />
          <Stack.Screen name="apple-health" options={detail} />
          <Stack.Screen name="diagnostic" options={detail} />
          <Stack.Screen
            name="pair"
            options={{
              presentation: 'modal',
              headerShown: true,
              headerTitle: () => <Text style={[caps(13), { color: C.text, letterSpacing: 1.6 }]}>Bracelet</Text>,
              headerStyle: { backgroundColor: C.page },
              headerShadowVisible: false,
              headerTintColor: C.text,
            }}
          />
          <Stack.Screen
            name="profile"
            options={{
              presentation: 'modal',
              headerShown: true,
              headerTitle: () => <Text style={[caps(13), { color: C.text, letterSpacing: 1.6 }]}>Profil</Text>,
              headerStyle: { backgroundColor: C.page },
              headerShadowVisible: false,
              headerTintColor: C.text,
            }}
          />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
    </GestureHandlerRootView>
  );
}
