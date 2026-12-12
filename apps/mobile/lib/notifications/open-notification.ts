import { t } from "@lingui/core/macro";
import * as Notifications from "expo-notifications";
import { router, useNavigationContainerRef } from "expo-router";
import type { NavigationState, PartialState } from "expo-router/react-navigation";
import { CommonActions } from "expo-router/react-navigation";
import { useEffect } from "react";
import { Alert } from "react-native";
import { currentApiBase } from "../api/api";
import { selectNotificationAccount } from "../auth/account-sessions";
import { currentSessionGeneration } from "../api/session";
import { closeSettingsSheet } from "../settings/settings-sheet";
import type { NotificationRoute } from "./notification-open";
import {
  notificationResponseRoute,
  notificationTargetLink,
  notifyNotificationThreadOpened,
  threadRouteId,
} from "./notification-open";

const openedResponses = new Set<string>();
let openAttempt = 0;
const retryGeneration = new Map<string, number>();

type NotificationNavigation = Pick<
  ReturnType<typeof useNavigationContainerRef>,
  "dispatch" | "getRootState"
>;

// Screens a notification may replace. Settings is closed for a notification either way.
const replaceableScreens = new Set(["index", "thread", "group-thread", "(settings)"]);

function findChatStack(root: NavigationState | undefined): NavigationState | undefined {
  let state: NavigationState | PartialState<NavigationState> | undefined = root;
  // Expo Router wraps the app's stack in its own root navigator.
  while (state?.stale === false) {
    if (state.type === "stack" && state.routeNames.includes("thread")) return state;
    state = state.routes[state.index]?.state;
  }
}

/** Opens the chat with the chat list under it, so Back returns to the list. Any other screen
 * in the stack (an editor, the share picker) stays, and the chat opens above it. */
function openNotificationThread(navigation: NotificationNavigation, target: NotificationRoute) {
  const stack = findChatStack(navigation.getRootState());
  if (!stack || stack.routes.some((route) => !replaceableScreens.has(route.name))) {
    closeSettingsSheet();
    router.push(target, {
      dangerouslySingular: threadRouteId,
      ...(!stack ? { withAnchor: true } : {}),
    });
    notifyNotificationThreadOpened(target);
    return;
  }

  const name = target.pathname.slice(1);
  const id = threadRouteId(name, target.params);
  const chat = stack.routes.findLast(
    (route) => route.name === name && threadRouteId(route.name, { ...route.params }) === id,
  );
  const inbox = stack.routes.find((route) => route.name === "index") ?? { name: "index" };
  // Keep the open chat's route key so a new delivery keeps the mounted screen and scroll.
  navigation.dispatch({
    ...CommonActions.reset({
      ...stack,
      index: 1,
      routes: [inbox, { ...chat, name, params: target.params }],
    }),
    target: stack.key,
  });
  notifyNotificationThreadOpened(target);
}

/** Expo's request identifier is the scheduled request. These pushes use the
 * thread id for that value, so a later delivery of the same thread shares it.
 * Legacy pushes without a delivery id can still be distinguished by their Expo delivery date. */
function occurrenceKey(response: Notifications.NotificationResponse): string | null {
  const identifier = response.notification.request.identifier;
  if (!identifier) return null;
  const data = response.notification.request.content.data;
  const deliveryId =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>).deliveryId
      : undefined;
  const occurrence = typeof deliveryId === "string" ? deliveryId.trim() : "";
  if (occurrence) return JSON.stringify([identifier, "deliveryId", occurrence]);
  const { date } = response.notification;
  if (Number.isFinite(date) && date > 0) return JSON.stringify([identifier, "date", date]);
  return JSON.stringify([identifier]);
}

function clearNotificationResponseIfCurrent(key: string): void {
  const last = Notifications.getLastNotificationResponse();
  if (last && key === occurrenceKey(last)) Notifications.clearLastNotificationResponse();
}

/** The notification's login is not on this device; signing in to it opens the notification. */
export function promptNotificationSignIn(target: string): void {
  Alert.alert(t`Sign in to open this notification`, undefined, [
    { text: t`Cancel`, style: "cancel" },
    {
      text: t`Sign in`,
      onPress: () => {
        closeSettingsSheet();
        router.replace({
          pathname: "/sign-in",
          params: { mode: "in", addAccount: "1", notificationTarget: target },
        });
      },
    },
  ]);
}

export async function openNotificationResponse(
  response: Notifications.NotificationResponse | null | undefined,
  navigation: NotificationNavigation,
): Promise<boolean> {
  if (!response) return false;
  const key = occurrenceKey(response);
  if (!key || openedResponses.has(key)) return false;
  const currentGeneration = currentSessionGeneration();
  const prior = retryGeneration.get(key);
  if (prior !== undefined && currentGeneration !== prior) {
    clearNotificationResponseIfCurrent(key);
    retryGeneration.delete(key);
    openedResponses.add(key);
    return false;
  }
  const target = notificationResponseRoute(response, Notifications.DEFAULT_ACTION_IDENTIFIER);
  if (!target) return false;
  // Claim before the session read so a cold-start hook and the tap listener
  // cannot both open the same response.
  openedResponses.add(key);
  const attempt = ++openAttempt;
  try {
    retryGeneration.set(key, currentGeneration);
    const account = await selectNotificationAccount(
      target.params.userId,
      target.params.apiBase,
      () => attempt === openAttempt,
    );
    if (attempt !== openAttempt) {
      openedResponses.delete(key);
      return false;
    }
    if (account !== "selected") {
      // Expo keeps this tap as the last response. Leaving it there would open
      // the thread on a later cold start, after sign-in, with no new tap.
      // A newer delivery can become last while this session read is in flight.
      clearNotificationResponseIfCurrent(key);
      openedResponses.delete(key);
      if (account === "signed-out") promptNotificationSignIn(notificationTargetLink(target));
      return false;
    }
    if (target.params.apiBase) target.params.apiBase = currentApiBase();
    openNotificationThread(navigation, target);
    clearNotificationResponseIfCurrent(key);
    retryGeneration.delete(key);
    return true;
  } catch {
    openedResponses.delete(key);
    return false;
  }
}

/** Opens the thread for a notification tap, including the tap that cold-started the app. */
export function useNotificationResponses(enabled: boolean): void {
  const navigation = useNavigationContainerRef();
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!enabled) return;
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void openNotificationResponse(response, navigation);
    });
    return () => subscription.remove();
  }, [enabled, navigation]);

  useEffect(() => {
    if (!enabled || !lastResponse) return;
    void openNotificationResponse(lastResponse, navigation);
  }, [enabled, lastResponse, navigation]);
}
