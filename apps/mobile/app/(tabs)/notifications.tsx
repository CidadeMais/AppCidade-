import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTabBarSpace } from "../../components/AppTabBar";
import { useMarkRead, useNotifications } from "../../hooks/use-notifications";
import { timeAgo } from "../../lib/community";
import { formatPoints, NOTIFICATION_ICON } from "../../lib/gamification";
import type { AppNotification } from "../../lib/types";
import { colors, type } from "../../theme";

/**
 * Notificações dentro do app (D-038): desfechos das suas ocorrências e verificações, pontos,
 * nível, comentários e decisões da moderação. Sem push. Tocar abre a ocorrência ligada.
 */
export default function NotificationsScreen() {
  const router = useRouter();
  const tabBarSpace = useTabBarSpace();
  const query = useNotifications();
  const markRead = useMarkRead();
  const data = query.data;

  // Ao voltar para a aba, recarrega (a API consolida os pontos nesse momento).
  useFocusEffect(
    useCallback(() => {
      void query.refetch();
    }, [query.refetch]),
  );

  function open(item: AppNotification) {
    if (!item.read) markRead.mutate([item.id]);
    if (item.occurrenceId) {
      router.push({ pathname: "/occurrence/[id]", params: { id: item.occurrenceId } });
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <Text style={styles.title}>Notificações</Text>
        {data && data.unread > 0 ? (
          <Pressable
            onPress={() => markRead.mutate(undefined)}
            disabled={markRead.isPending}
            hitSlop={8}
            accessibilityRole="button"
            style={({ pressed }) => pressed && styles.pressed}
          >
            <Text style={styles.markAll}>Marcar tudo como lido</Text>
          </Pressable>
        ) : null}
      </View>

      <FlatList
        data={data?.items ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: tabBarSpace + 16 }]}
        refreshControl={
          <RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />
        }
        ListEmptyComponent={
          query.isLoading ? (
            <ActivityIndicator style={styles.loader} color={colors.primary} />
          ) : query.isError ? (
            <Text style={styles.empty}>Não foi possível carregar. Puxe para tentar de novo.</Text>
          ) : (
            <View style={styles.emptyBox}>
              <Ionicons name="notifications-outline" size={36} color={colors.muted} />
              <Text style={styles.empty}>
                Nenhuma notificação por enquanto. Avisos sobre suas ocorrências, verificações e pontos aparecerão aqui.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => open(item)}
            accessibilityRole="button"
            accessibilityLabel={`${item.read ? "" : "Não lida. "}${item.title}. ${item.body}`}
            style={({ pressed }) => [styles.row, !item.read && styles.unread, pressed && styles.pressed]}
          >
            <View style={[styles.icon, item.type === "LEVEL_UP" && styles.iconHighlight]}>
              <Ionicons
                name={NOTIFICATION_ICON[item.type] as keyof typeof Ionicons.glyphMap}
                size={20}
                color={item.type === "LEVEL_UP" ? colors.onPrimary : colors.text}
              />
            </View>
            <View style={styles.rowText}>
              <View style={styles.rowTop}>
                <Text style={styles.rowTitle} numberOfLines={2}>{item.title}</Text>
                {item.points ? (
                  <Text style={[styles.points, item.points < 0 && styles.pointsNegative]}>{formatPoints(item.points)}</Text>
                ) : null}
              </View>
              <Text style={styles.rowBody}>{item.body}</Text>
              <Text style={styles.rowTime}>{timeAgo(item.createdAt)}</Text>
            </View>
            {!item.read ? <View style={styles.dot} /> : null}
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingTop: 36,
    paddingHorizontal: 26,
    paddingBottom: 12,
    gap: 12,
  },
  title: {
    ...type.largeTitle,
    flexShrink: 1,
  },
  markAll: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: "700",
    paddingBottom: 8,
  },
  list: {
    paddingHorizontal: 16,
    gap: 8,
  },
  loader: {
    marginTop: 40,
  },
  emptyBox: {
    alignItems: "center",
    gap: 10,
    marginTop: 40,
    paddingHorizontal: 20,
  },
  empty: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    backgroundColor: colors.background,
  },
  unread: {
    borderColor: colors.primary,
    backgroundColor: colors.backgroundTint,
  },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.tagGrey,
  },
  iconHighlight: {
    backgroundColor: colors.primary,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  rowTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    fontWeight: "700",
  },
  points: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: "800",
  },
  pointsNegative: {
    color: colors.error,
  },
  rowBody: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
  },
  rowTime: {
    ...type.small,
    color: colors.muted,
    marginTop: 2,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
    marginTop: 6,
  },
  pressed: {
    opacity: 0.7,
  },
});
