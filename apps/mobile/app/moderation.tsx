import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BackButton } from "../components/BackButton";
import { OptionSheet } from "../components/OptionSheet";
import { StatusPill } from "../components/StatusPill";
import { api, ApiError } from "../lib/api";
import { reasonsSummary, timeAgo } from "../lib/community";
import { STATUS_LABEL } from "../lib/format";
import type { ModerationItem, OccurrenceStatus } from "../lib/types";
import { useAuthStore } from "../store/auth";
import { colors, type } from "../theme";

const queueKey = ["moderation", "queue"] as const;
const STATUSES: OccurrenceStatus[] = ["REPORTADA", "RECEBIDA", "EM_ANALISE", "EM_ATENDIMENTO", "RESOLVIDA", "ARQUIVADA", "INVALIDA"];

/**
 * Moderação dentro do app (D-037), só para MANAGER/ADMIN: fila de denúncias abertas, decisão
 * ("procede" / "não procede"), mudança do status oficial e bloqueio do autor (só ADMIN).
 */
export default function ModerationScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const role = useAuthStore((state) => state.user?.role);
  const isAdmin = role === "ADMIN";
  const allowed = role === "ADMIN" || role === "MANAGER";
  const query = useQuery({
    queryKey: queueKey,
    queryFn: () => api<ModerationItem[]>("/moderation/queue"),
    enabled: allowed,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [statusFor, setStatusFor] = useState<ModerationItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key);
    setMessage(null);
    try {
      await action();
      setMessage(done);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queueKey }),
        queryClient.invalidateQueries({ queryKey: ["occurrences"] }),
      ]);
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : "Não foi possível concluir a ação.");
    } finally {
      setBusy(null);
    }
  }

  function decide(item: ModerationItem, decision: "UPHOLD" | "REJECT") {
    const what = item.targetType === "OCCURRENCE" ? "a ocorrência" : "o comentário";
    const text =
      decision === "UPHOLD"
        ? `As denúncias procedem: ${what} fica oculto(a) para o público.`
        : `As denúncias não procedem: ${what} volta a aparecer, se estava oculto(a) por denúncias.`;
    Alert.alert(decision === "UPHOLD" ? "Denúncias procedem?" : "Denúncias não procedem?", text, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Confirmar",
        style: decision === "UPHOLD" ? "destructive" : "default",
        onPress: () =>
          void run(
            `${item.targetId}:${decision}`,
            () => api("/moderation/decide", { body: { targetType: item.targetType, targetId: item.targetId, decision } }),
            decision === "UPHOLD" ? "Conteúdo ocultado." : "Denúncias rejeitadas.",
          ),
      },
    ]);
  }

  function toggleBlock(item: ModerationItem) {
    const blocked = Boolean(item.author.blockedAt);
    Alert.alert(
      blocked ? "Desbloquear conta?" : "Bloquear conta?",
      blocked
        ? `${item.author.name} volta a poder entrar e publicar.`
        : `${item.author.name} não poderá entrar nem publicar. O que já publicou continua como está.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: blocked ? "Desbloquear" : "Bloquear",
          style: blocked ? "default" : "destructive",
          onPress: () =>
            void run(
              `${item.author.id}:block`,
              () => api(`/moderation/users/${item.author.id}/${blocked ? "unblock" : "block"}`, { method: "POST" }),
              blocked ? "Conta desbloqueada." : "Conta bloqueada.",
            ),
        },
      ],
    );
  }

  function changeStatus(status: OccurrenceStatus) {
    const item = statusFor;
    setStatusFor(null);
    if (!item?.occurrence) return;
    void run(
      `${item.targetId}:status`,
      () => api(`/admin/occurrences/${item.occurrence!.id}/status`, { method: "PATCH", body: { status } }),
      `Status alterado para ${STATUS_LABEL[status]}.`,
    );
  }

  if (!allowed) {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <View style={styles.top}>
          <Text style={styles.kicker}>Moderação</Text>
          <BackButton />
        </View>
        <Text style={styles.empty}>Área restrita à equipe da prefeitura.</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.top}>
        <Text style={styles.kicker}>Moderação</Text>
        <BackButton />
      </View>
      {message ? <Text style={styles.message}>{message}</Text> : null}

      <FlatList
        data={query.data ?? []}
        keyExtractor={(item) => `${item.targetType}:${item.targetId}`}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
        ListHeaderComponent={
          <Text style={styles.intro}>
            Denúncias abertas, das mais denunciadas para as menos. Com 3 denúncias de pessoas diferentes, o conteúdo já fica oculto até a sua decisão.
          </Text>
        }
        ListEmptyComponent={
          query.isLoading ? (
            <ActivityIndicator style={styles.loader} color={colors.primary} />
          ) : query.isError ? (
            <Text style={styles.empty}>Não foi possível carregar a fila. Puxe para tentar de novo.</Text>
          ) : (
            <View style={styles.emptyBox}>
              <Ionicons name="shield-checkmark-outline" size={36} color={colors.primary} />
              <Text style={styles.empty}>Nenhuma denúncia aberta.</Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const occ = item.occurrence;
          const com = item.comment;
          const hidden = occ?.hidden ?? com?.hidden ?? false;
          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.typeBadge}>{item.targetType === "OCCURRENCE" ? "Ocorrência" : "Comentário"}</Text>
                {hidden ? <Text style={[styles.typeBadge, styles.hiddenBadge]}>Oculto</Text> : null}
                <Text style={styles.since}>{timeAgo(item.since)}</Text>
              </View>

              {occ ? (
                <Pressable onPress={() => router.push({ pathname: "/occurrence/[id]", params: { id: occ.id } })} style={styles.preview}>
                  {occ.thumbnailUrl ? <Image source={{ uri: occ.thumbnailUrl }} style={styles.thumb} /> : <View style={[styles.thumb, styles.noThumb]} />}
                  <View style={styles.previewText}>
                    <Text style={styles.title} numberOfLines={2}>{occ.title}</Text>
                    <Text style={styles.meta} numberOfLines={2}>{occ.category} · {occ.description}</Text>
                    <View style={styles.pillRow}><StatusPill status={occ.status} /></View>
                  </View>
                </Pressable>
              ) : com ? (
                <View style={styles.commentBox}>
                  <Text style={styles.commentBody}>“{com.body}”</Text>
                  <Text style={styles.meta}>Em: {com.occurrenceTitle}</Text>
                </View>
              ) : null}

              <Text style={styles.reasons}>{reasonsSummary(item.reasons)}</Text>
              {item.notes.map((note, i) => (
                <Text key={i} style={styles.note}>“{note}”</Text>
              ))}
              <Text style={styles.meta}>
                Autor: {item.author.name} · {item.author.email}
                {item.author.blockedAt ? " · bloqueado" : ""}
              </Text>

              <View style={styles.actions}>
                <ActionButton label="Procede" icon="eye-off-outline" tone="danger" busy={busy === `${item.targetId}:UPHOLD`} onPress={() => decide(item, "UPHOLD")} />
                <ActionButton label="Não procede" icon="checkmark-outline" busy={busy === `${item.targetId}:REJECT`} onPress={() => decide(item, "REJECT")} />
              </View>
              <View style={styles.actions}>
                {occ ? (
                  <ActionButton label="Mudar status" icon="swap-vertical-outline" busy={busy === `${item.targetId}:status`} onPress={() => setStatusFor(item)} />
                ) : null}
                {isAdmin ? (
                  <ActionButton
                    label={item.author.blockedAt ? "Desbloquear autor" : "Bloquear autor"}
                    icon={item.author.blockedAt ? "lock-open-outline" : "lock-closed-outline"}
                    tone={item.author.blockedAt ? undefined : "danger"}
                    busy={busy === `${item.author.id}:block`}
                    onPress={() => toggleBlock(item)}
                  />
                ) : null}
              </View>
            </View>
          );
        }}
      />

      <OptionSheet
        visible={statusFor !== null}
        title="Status oficial"
        message="O status oficial é da prefeitura; a situação na comunidade continua separada."
        options={STATUSES.map((status) => ({
          value: status,
          label: STATUS_LABEL[status] + (statusFor?.occurrence?.status === status ? " (atual)" : ""),
        }))}
        onSelect={changeStatus}
        onClose={() => setStatusFor(null)}
      />
    </SafeAreaView>
  );
}

function ActionButton({
  label,
  icon,
  onPress,
  busy,
  tone,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  busy?: boolean;
  tone?: "danger";
}) {
  const color = tone === "danger" ? colors.error : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      style={({ pressed }) => [styles.action, tone === "danger" && styles.actionDanger, pressed && styles.pressed]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <>
          <Ionicons name={icon} size={16} color={color} />
          <Text style={[styles.actionText, { color }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.background,
  },
  top: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 26,
    paddingTop: 12,
    paddingBottom: 12,
  },
  kicker: {
    ...type.subtitleMedium,
  },
  list: {
    paddingHorizontal: 20,
    paddingBottom: 40,
    gap: 14,
  },
  intro: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 4,
  },
  message: {
    marginHorizontal: 26,
    marginBottom: 8,
    color: colors.text,
    fontSize: 13,
  },
  loader: {
    marginTop: 40,
  },
  emptyBox: {
    alignItems: "center",
    gap: 8,
    marginTop: 40,
  },
  empty: {
    color: colors.muted,
    textAlign: "center",
    paddingHorizontal: 26,
    paddingTop: 12,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    padding: 14,
    gap: 8,
    backgroundColor: colors.background,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  typeBadge: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.text,
    backgroundColor: colors.tagGrey,
    borderRadius: 30,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: "hidden",
  },
  hiddenBadge: {
    color: colors.error,
  },
  since: {
    ...type.small,
    color: colors.muted,
    marginLeft: "auto",
  },
  preview: {
    flexDirection: "row",
    gap: 12,
  },
  thumb: {
    width: 72,
    height: 72,
    borderRadius: 10,
    backgroundColor: colors.grid,
  },
  noThumb: {
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  previewText: {
    flex: 1,
    gap: 2,
  },
  pillRow: {
    flexDirection: "row",
    marginTop: 4,
  },
  title: {
    ...type.section,
  },
  meta: {
    ...type.small,
    color: colors.muted,
  },
  commentBox: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.backgroundTint,
    gap: 4,
  },
  commentBody: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
  },
  reasons: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "700",
  },
  note: {
    color: colors.text,
    fontSize: 13,
    fontStyle: "italic",
  },
  actions: {
    flexDirection: "row",
    gap: 8,
  },
  action: {
    flex: 1,
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 50,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    paddingHorizontal: 10,
  },
  actionDanger: {
    borderColor: colors.error,
  },
  actionText: {
    fontSize: 13,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
});
