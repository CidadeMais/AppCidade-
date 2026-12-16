import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useOccurrence, useTimeline } from "../hooks/use-feed";
import { profileKey } from "../hooks/use-profile";
import { api, ApiError } from "../lib/api";
import {
  COMMUNITY_VISUAL,
  communityFootnote,
  communityHeadline,
  displayName,
  REPORT_REASONS,
  reportReasonsFor,
  type ReportReason,
  shouldAskAuthor,
  timeAgo,
  timelineLabel,
  voteChangeWait,
} from "../lib/community";
import { formatReportedAgo, STATUS_LABEL } from "../lib/format";
import { distanceKm, formatDistance, type LatLng } from "../lib/geo";
import type { CommentItem, CommunityInfo, OccurrenceStatus, PublicOccurrence, SituationKind, TimelineEvent } from "../lib/types";
import { useAuthStore } from "../store/auth";
import { colors, statusVisual, statusVisualColors, type } from "../theme";
import { CategoryBadge } from "./CategoryBadge";
import { OptionSheet } from "./OptionSheet";
import { UserAvatar } from "./UserAvatar";
import { PrimaryButton } from "./PrimaryButton";
import { StatusPill } from "./StatusPill";

type OccurrenceDetailsProps = {
  occurrence: PublicOccurrence;
  /** Posição do usuário: distância na tela e faixa de distância do voto (não é guardada). */
  userPosition?: LatLng | null;
  /** Mostra o botão "Ver no mapa". */
  onShowOnMap?: () => void;
  /** Antes de abrir a edição (o modal fecha para a tela de edição aparecer). */
  onLeave?: () => void;
  /** Depois de remover (fechar o modal ou voltar da rota). */
  onRemoved?: () => void;
};

/** Confirmação de ação destrutiva: `Alert` no app; `window.confirm` na web (o Alert não tem botões lá). */
function confirmRemoval(): Promise<boolean> {
  const title = "Remover ocorrência?";
  const message =
    "Ela sai do mapa e do seu perfil, e a foto é apagada. Essa ação não pode ser desfeita.";
  if (Platform.OS === "web") {
    return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? false);
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: "Cancelar", style: "cancel", onPress: () => resolve(false) },
      { text: "Remover", style: "destructive", onPress: () => resolve(true) },
    ]);
  });
}

const SITUATION_OPTIONS: Array<{ kind: SituationKind; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { kind: "STILL_THERE", label: "Ainda está aqui", icon: "alert-circle-outline" },
  { kind: "RESOLVED", label: "Parece resolvido", icon: "checkmark-circle-outline" },
];

/**
 * Conteúdo de detalhes da ocorrência — o MESMO usado no modal (mapa, perto de você, perfil) e
 * na rota `/occurrence/[id]`. Foto, status oficial, a situação na comunidade (D-036: camada
 * separada do status oficial), informações, histórico e, para o autor, editar/remover (D-032).
 * Renderize com `key={occurrence.id}` para não herdar estado de outra ocorrência.
 */
export function OccurrenceDetails({
  occurrence: fromList,
  userPosition,
  onShowOnMap,
  onLeave,
  onRemoved,
}: OccurrenceDetailsProps) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const userName = useAuthStore((state) => state.user?.name ?? "");
  // O detalhe com login traz `viewer` (autor, meu voto, apoio); o modal recebe a ocorrência da
  // lista pública, então usa a versão detalhada assim que ela chega.
  const detailQuery = useOccurrence(fromList.id);
  const occurrence = detailQuery.data ?? fromList;
  const viewer = occurrence.viewer;
  const timelineQuery = useTimeline(occurrence.id);

  const [removing, setRemoving] = useState(false);
  const [authorError, setAuthorError] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [communityError, setCommunityError] = useState<string | null>(null);
  // Comentários e denúncia (D-037).
  const [commentText, setCommentText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<{ type: "OCCURRENCE" | "COMMENT"; id: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const point = { latitude: Number(occurrence.latitude), longitude: Number(occurrence.longitude) };
  const distance = userPosition ? distanceKm(userPosition, point) : null;
  const tint = statusVisualColors[statusVisual[occurrence.status]].pill;

  /** Aplica a resposta da API (o detalhe atualizado) e recarrega a lista e o histórico. */
  async function applyUpdate(updated: PublicOccurrence) {
    queryClient.setQueryData(["occurrences", occurrence.id, userId], updated);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["occurrences"], exact: true }),
      queryClient.invalidateQueries({ queryKey: ["occurrences", occurrence.id, "timeline"] }),
      queryClient.invalidateQueries({ queryKey: profileKey }),
    ]);
  }

  async function vote(kind: SituationKind) {
    if (sending) return;
    setCommunityError(null);
    setSending(kind);
    try {
      const updated = await api<PublicOccurrence>(`/occurrences/${occurrence.id}/situation`, {
        method: "PUT",
        body: { kind, ...(userPosition ? { latitude: userPosition.latitude, longitude: userPosition.longitude } : {}) },
      });
      await applyUpdate(updated);
    } catch (caught) {
      setCommunityError(caught instanceof ApiError ? caught.message : "Não foi possível registrar o voto.");
    } finally {
      setSending(null);
    }
  }

  async function toggleSupport() {
    if (sending || !viewer) return;
    setCommunityError(null);
    setSending("support");
    try {
      const updated = await api<PublicOccurrence>(`/occurrences/${occurrence.id}/support`, {
        method: viewer.supported ? "DELETE" : "PUT",
      });
      await applyUpdate(updated);
    } catch (caught) {
      setCommunityError(caught instanceof ApiError ? caught.message : "Não foi possível registrar o apoio.");
    } finally {
      setSending(null);
    }
  }

  async function refreshTimeline() {
    await queryClient.invalidateQueries({ queryKey: ["occurrences", occurrence.id, "timeline"] });
  }

  async function sendComment() {
    const body = commentText.trim();
    if (commentBusy || body.length < 3) {
      if (body.length < 3) setCommentError("Escreva pelo menos 3 caracteres.");
      return;
    }
    setCommentError(null);
    setCommentBusy(true);
    try {
      if (editingId) {
        await api(`/comments/${editingId}`, { method: "PATCH", body: { body } });
      } else {
        await api(`/occurrences/${occurrence.id}/comments`, { body: { body } });
      }
      setCommentText("");
      setEditingId(null);
      await refreshTimeline();
    } catch (caught) {
      setCommentError(caught instanceof ApiError ? caught.message : "Não foi possível enviar o comentário.");
    } finally {
      setCommentBusy(false);
    }
  }

  /** Menu do comentário: editar (até 15 min) e excluir para quem escreveu; denunciar para os outros. */
  function openCommentMenu(item: CommentItem) {
    if (item.state !== "visible") return;
    if (!item.mine) {
      setReportTarget({ type: "COMMENT", id: item.id });
      return;
    }
    const buttons: Parameters<typeof Alert.alert>[2] = [];
    if (item.canEdit) {
      buttons.push({
        text: "Editar",
        onPress: () => {
          setEditingId(item.id);
          setCommentText(item.body ?? "");
        },
      });
    }
    buttons.push({
      text: "Excluir",
      style: "destructive",
      onPress: () => {
        void (async () => {
          try {
            await api(`/comments/${item.id}`, { method: "DELETE" });
            await refreshTimeline();
          } catch (caught) {
            setCommentError(caught instanceof ApiError ? caught.message : "Não foi possível excluir.");
          }
        })();
      },
    });
    buttons.push({ text: "Cancelar", style: "cancel" });
    Alert.alert("Seu comentário", item.canEdit ? "Você pode editar por até 15 minutos depois de publicar." : undefined, buttons);
  }

  async function sendReport(reason: ReportReason) {
    const target = reportTarget;
    setReportTarget(null);
    if (!target) return;
    try {
      await api("/reports", { body: { targetType: target.type, targetId: target.id, reason } });
      setNotice("Denúncia enviada. A moderação vai analisar. Obrigado por ajudar!");
      if (target.type === "COMMENT") await refreshTimeline();
    } catch (caught) {
      setNotice(caught instanceof ApiError ? caught.message : "Não foi possível enviar a denúncia.");
    }
  }

  function openEdit() {
    onLeave?.();
    router.push({ pathname: "/occurrence/edit/[id]", params: { id: occurrence.id } });
  }

  async function remove() {
    if (removing || !(await confirmRemoval())) return;
    setAuthorError(null);
    setRemoving(true);
    try {
      await api(`/occurrences/${occurrence.id}`, { method: "DELETE" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["occurrences"] }),
        queryClient.invalidateQueries({ queryKey: profileKey }),
      ]);
      onRemoved?.();
    } catch (caught) {
      setAuthorError(
        caught instanceof ApiError ? caught.message : "Não foi possível remover a ocorrência.",
      );
      // A situação pode ter mudado (ex.: o gestor assumiu): recarrega o `viewer`.
      void detailQuery.refetch();
    } finally {
      setRemoving(false);
    }
  }

  const timeline = timelineQuery.data ?? [];
  const isStaffViewer = useAuthStore((state) => state.user?.role === "MANAGER" || state.user?.role === "ADMIN");

  return (
    <View>
      {/* Oculta por denúncias/moderação (D-037): só o autor e a moderação chegam aqui. */}
      {occurrence.hidden ? (
        <View style={styles.hiddenBanner}>
          <Ionicons name="eye-off-outline" size={18} color={colors.error} />
          <Text style={styles.hiddenText}>
            {viewer?.isAuthor
              ? "Esta ocorrência está oculta por denúncias e aguarda a revisão da moderação. Os outros usuários não a veem."
              : "Oculta para o público (denúncias ou moderação)."}
          </Text>
        </View>
      ) : null}

      {/* Foto em destaque, com o canto característico do Figma. */}
      {occurrence.thumbnailUrl ? (
        <Image
          source={{ uri: occurrence.thumbnailUrl }}
          style={styles.photo}
          resizeMode="cover"
          accessibilityLabel="Foto da ocorrência"
        />
      ) : (
        <View style={[styles.photo, styles.noPhoto]}>
          <Ionicons name="image-outline" size={28} color={colors.muted} />
          <Text style={styles.noPhotoText}>Sem foto disponível</Text>
        </View>
      )}

      <View style={styles.header}>
        <CategoryBadge name={occurrence.category.name} size={44} shape="rounded" backgroundColor={tint} />
        <View style={styles.headerText}>
          <Text style={styles.category} numberOfLines={2}>
            {/* Ocorrências antigas e a categoria "Outros" não têm subcategoria (D-022). */}
            {occurrence.subcategory
              ? `${occurrence.category.name} · ${occurrence.subcategory.name}`
              : occurrence.category.name}
          </Text>
          <Text style={styles.ago}>há {formatReportedAgo(occurrence.createdAt)}</Text>
        </View>
        <StatusPill status={occurrence.status} />
      </View>

      <Text style={styles.title}>{occurrence.title}</Text>
      {occurrence.description ? <Text style={styles.body}>{occurrence.description}</Text> : null}

      {occurrence.community ? (
        <CommunityCard
          community={occurrence.community}
          occurrence={occurrence}
          sending={sending}
          error={communityError}
          onVote={(kind) => void vote(kind)}
          onToggleSupport={() => void toggleSupport()}
        />
      ) : null}

      <View style={styles.infoBlock}>
        <InfoRow icon="location-outline">
          {distance !== null ? `A ${formatDistance(distance)} de você · ` : ""}
          {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
        </InfoRow>
        <InfoRow icon="calendar-outline">Registrada em {formatDateTime(occurrence.createdAt)}</InfoRow>
      </View>

      {onShowOnMap ? (
        <PrimaryButton label="Ver no mapa" variant="secondary" onPress={onShowOnMap} style={styles.mapButton} />
      ) : null}

      {/* Histórico e comentários (D-036/D-037), do mais recente para o mais antigo. */}
      <Text style={styles.section}>Histórico e comentários</Text>
      {viewer && !occurrence.hidden ? (
        <View style={styles.composer}>
          {editingId ? <Text style={styles.meta}>Editando seu comentário</Text> : null}
          <TextInput
            value={commentText}
            onChangeText={(value) => setCommentText(value.slice(0, 500))}
            placeholder={viewer.myVote ? "Conte o que você viu (opcional)" : "Escreva um comentário"}
            placeholderTextColor={colors.muted}
            multiline
            style={styles.commentInput}
            accessibilityLabel="Comentário"
          />
          <View style={styles.composerFooter}>
            <Text style={styles.composerHint} numberOfLines={2}>
              {viewer.isAuthor
                ? `Aparece como “${displayName(userName)}”, autor do relato.`
                : `Aparece como “${displayName(userName)}”.`}
            </Text>
            {editingId ? (
              <Pressable
                onPress={() => {
                  setEditingId(null);
                  setCommentText("");
                }}
                hitSlop={8}
              >
                <Text style={styles.composerCancel}>Cancelar</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void sendComment()}
              disabled={commentBusy || commentText.trim().length === 0}
              accessibilityRole="button"
              accessibilityLabel={editingId ? "Salvar comentário" : "Enviar comentário"}
              style={({ pressed }) => [
                styles.sendButton,
                (commentBusy || commentText.trim().length === 0) && styles.sendDisabled,
                pressed && styles.pressed,
              ]}
            >
              {commentBusy ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Ionicons name={editingId ? "checkmark" : "send"} size={16} color={colors.onPrimary} />
              )}
            </Pressable>
          </View>
          {commentError ? <Text style={styles.error}>{commentError}</Text> : null}
        </View>
      ) : null}
      {timeline.length > 0 ? (
        <View>
          {timeline.map((item, index) => (
            <View key={item.type === "COMMENT" ? item.id : `${item.type}-${item.at}-${index}`} style={styles.timelineRow}>
              <View style={styles.timelineRail}>
                {item.type === "COMMENT" ? (
                  <UserAvatar uri={item.author?.avatarUrl} size={22} />
                ) : (
                  <View style={[styles.timelineDot, index === 0 && styles.timelineDotCurrent]} />
                )}
                {index < timeline.length - 1 ? <View style={styles.timelineLine} /> : null}
              </View>
              {item.type === "COMMENT" ? (
                <CommentRow item={item} onMenu={() => openCommentMenu(item)} />
              ) : (
                <View style={styles.timelineText}>
                  <Text style={styles.timelineLabel}>
                    {timelineLabel(item as TimelineEvent, (s) => STATUS_LABEL[s as OccurrenceStatus] ?? s)}
                  </Text>
                  <Text style={styles.meta}>{formatDateTime(item.at)}</Text>
                </View>
              )}
            </View>
          ))}
        </View>
      ) : null}

      {/* Denúncia (D-037): para quem não é o autor nem da moderação. */}
      {viewer && !viewer.isAuthor && !isStaffViewer && !occurrence.hidden ? (
        <Pressable
          onPress={() => setReportTarget({ type: "OCCURRENCE", id: occurrence.id })}
          accessibilityRole="button"
          style={({ pressed }) => [styles.reportLink, pressed && styles.pressed]}
        >
          <Ionicons name="flag-outline" size={15} color={colors.muted} />
          <Text style={styles.reportText}>Denunciar ocorrência</Text>
        </Pressable>
      ) : null}
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}

      <OptionSheet
        visible={reportTarget !== null}
        title={reportTarget?.type === "COMMENT" ? "Denunciar comentário" : "Denunciar ocorrência"}
        message="Com 3 denúncias de pessoas diferentes, o conteúdo fica oculto até a moderação analisar."
        options={reportReasonsFor(reportTarget?.type ?? "OCCURRENCE").map((reason) => ({
          value: reason,
          label: REPORT_REASONS[reason].label,
          description: REPORT_REASONS[reason].description,
        }))}
        onSelect={(reason) => void sendReport(reason)}
        onClose={() => setReportTarget(null)}
      />

      {/* Só para o autor (D-032): editar/remover enquanto "em análise"; depois, só o aviso. */}
      {viewer?.isAuthor ? (
        <>
          <Text style={styles.section}>Sua ocorrência</Text>
          {viewer.canEdit ? (
            <>
              <PrimaryButton
                label="Editar ocorrência"
                variant="secondary"
                onPress={openEdit}
                disabled={removing}
              />
              <Pressable
                onPress={() => void remove()}
                disabled={removing}
                accessibilityRole="button"
                accessibilityLabel="Remover ocorrência"
                style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
              >
                <Text style={styles.removeText}>
                  {removing ? "Removendo…" : "Remover ocorrência"}
                </Text>
              </Pressable>
              <Text style={styles.meta}>
                Você pode editar ou remover enquanto ela estiver em análise.
              </Text>
            </>
          ) : (
            <Text style={styles.body}>
              Esta ocorrência já está sendo tratada pela prefeitura e não pode mais ser editada
              nem removida.
            </Text>
          )}
          {authorError ? <Text style={styles.error}>{authorError}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

/** Cartão "Situação na comunidade" (D-036): selo tracejado, votos e "também me afeta". */
function CommunityCard({
  community,
  occurrence,
  sending,
  error,
  onVote,
  onToggleSupport,
}: {
  community: CommunityInfo;
  occurrence: PublicOccurrence;
  sending: string | null;
  error: string | null;
  onVote: (kind: SituationKind) => void;
  onToggleSupport: () => void;
}) {
  const visual = COMMUNITY_VISUAL[community.state];
  const viewer = occurrence.viewer;
  const myVote = viewer?.myVote ?? null;
  const wait = voteChangeWait(myVote?.canChangeAt);
  const footnote = communityFootnote(community);
  const toneColor = visual.tone === "alert" ? colors.error : visual.tone === "strong" ? colors.text : colors.muted;

  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <Text style={styles.cardTitle}>Situação na comunidade</Text>
        {/* Contorno tracejado: distingue do status oficial (pílula cheia), sem usar o verde. */}
        <View style={[styles.chip, { borderColor: toneColor }]}>
          <Ionicons name={visual.icon as keyof typeof Ionicons.glyphMap} size={13} color={toneColor} />
          <Text style={[styles.chipText, { color: toneColor }]}>{visual.label}</Text>
        </View>
      </View>
      <Text style={styles.cardHeadline}>{communityHeadline(community)}</Text>
      {footnote ? <Text style={styles.meta}>{footnote}</Text> : null}

      {community.frozen ? (
        <Text style={styles.cardNote}>
          Votação encerrada: a prefeitura marcou esta ocorrência como {STATUS_LABEL[occurrence.status].toLowerCase()}.
        </Text>
      ) : viewer ? (
        <>
          {shouldAskAuthor(occurrence) ? (
            <View style={styles.ask}>
              <Ionicons name="time-outline" size={16} color={colors.text} />
              <Text style={styles.askText}>Sua ocorrência está sem atualizações há mais de 30 dias. O problema ainda existe?</Text>
            </View>
          ) : community.stale ? (
            <Text style={styles.cardNote}>Sem atualizações há mais de 60 dias. Você passou por lá?</Text>
          ) : null}

          <Text style={styles.question}>{viewer.isAuthor ? "Como está o problema agora?" : "Você passou por lá?"}</Text>
          <View style={styles.situationRow}>
            {SITUATION_OPTIONS.map((option) => {
              const chosen = myVote?.kind === option.kind;
              const locked = Boolean(myVote && !chosen && wait);
              return (
                <Pressable
                  key={option.kind}
                  onPress={() => onVote(option.kind)}
                  disabled={sending !== null || chosen || locked}
                  accessibilityRole="button"
                  accessibilityState={{ selected: chosen, disabled: locked }}
                  style={({ pressed }) => [
                    styles.situation,
                    chosen && styles.situationChosen,
                    locked && styles.situationLocked,
                    pressed && styles.pressed,
                  ]}
                >
                  {sending === option.kind ? (
                    <ActivityIndicator size="small" color={chosen ? colors.background : colors.primary} />
                  ) : (
                    <>
                      <Ionicons name={option.icon} size={18} color={chosen ? colors.background : colors.text} />
                      <Text style={[styles.situationLabel, chosen && styles.situationLabelChosen]}>{option.label}</Text>
                    </>
                  )}
                </Pressable>
              );
            })}
          </View>
          {myVote ? (
            <Text style={styles.meta}>
              Seu voto: {myVote.kind === "STILL_THERE" ? "ainda está aqui" : "parece resolvido"} · {timeAgo(myVote.at)}
              {wait ? `. Você pode mudar ${wait}.` : "."}
            </Text>
          ) : null}
          {viewer.isAuthor ? (
            <Text style={styles.meta}>
              Como autor, seu “ainda está aqui” não conta como confirmação; ela vem de outras pessoas.
            </Text>
          ) : (
            <Pressable
              onPress={onToggleSupport}
              disabled={sending !== null}
              accessibilityRole="button"
              accessibilityState={{ selected: viewer.supported }}
              style={({ pressed }) => [styles.support, viewer.supported && styles.supportOn, pressed && styles.pressed]}
            >
              {sending === "support" ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <>
                  <Ionicons
                    name={viewer.supported ? "heart" : "heart-outline"}
                    size={16}
                    color={viewer.supported ? colors.primary : colors.text}
                  />
                  <Text style={[styles.supportText, viewer.supported && styles.supportTextOn]}>
                    Também me afeta{community.supports > 0 ? ` · ${community.supports}` : ""}
                  </Text>
                </>
              )}
            </Pressable>
          )}
        </>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/** Comentário na linha do tempo: "Maria S.", selos, selo do voto e menu (D-037). */
function CommentRow({ item, onMenu }: { item: CommentItem; onMenu: () => void }) {
  if (item.state === "removed") {
    return (
      <View style={styles.timelineText}>
        <Text style={styles.commentMuted}>Comentário removido pelo autor</Text>
        <Text style={styles.meta}>{formatDateTime(item.at)}</Text>
      </View>
    );
  }
  return (
    <View style={styles.timelineText}>
      <View style={styles.commentHead}>
        <Text style={styles.commentAuthor}>{item.author?.name ?? "Morador"}</Text>
        {item.author?.isStaff ? <Text style={[styles.badge, styles.badgeStaff]}>Prefeitura</Text> : null}
        {item.author?.isOccurrenceAuthor ? <Text style={styles.badge}>Autor do relato</Text> : null}
        <Pressable onPress={onMenu} hitSlop={10} accessibilityRole="button" accessibilityLabel={item.mine ? "Opções do comentário" : "Denunciar comentário"} style={styles.commentMenu}>
          <Ionicons name={item.mine ? "ellipsis-horizontal" : "flag-outline"} size={15} color={colors.muted} />
        </Pressable>
      </View>
      {item.vote ? (
        <Text style={styles.commentVote}>● {item.vote === "STILL_THERE" ? "Ainda está aqui" : "Parece resolvido"}</Text>
      ) : null}
      {item.state === "hidden" ? (
        <Text style={styles.commentMuted}>
          {item.body ? `${item.body}\n` : ""}Oculto por denúncias, em revisão pela moderação.
        </Text>
      ) : (
        <Text style={styles.commentBody}>{item.body}</Text>
      )}
      <Text style={styles.meta}>
        {timeAgo(item.at)}
        {item.edited ? " · editado" : ""}
      </Text>
    </View>
  );
}

function InfoRow({ icon, children }: { icon: keyof typeof Ionicons.glyphMap; children: ReactNode }) {
  return (
    <View style={styles.infoRow}>
      <Ionicons name={icon} size={18} color={colors.muted} />
      <Text style={styles.infoText}>{children}</Text>
    </View>
  );
}

function formatDateTime(iso: string) {
  const date = new Date(iso);
  const day = date.toLocaleDateString("pt-BR");
  const time = date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${day} às ${time}`;
}

const styles = StyleSheet.create({
  photo: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 25,
    borderWidth: 1,
    borderColor: "rgba(0,0,0,0.5)",
    backgroundColor: colors.grid,
  },
  noPhoto: {
    aspectRatio: 3,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  noPhotoText: {
    color: colors.muted,
    fontSize: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 16,
  },
  headerText: {
    flex: 1,
  },
  category: {
    ...type.section,
  },
  ago: {
    ...type.small,
    color: colors.muted,
    marginTop: 2,
  },
  title: {
    ...type.title,
    fontSize: 22,
    lineHeight: 27,
    fontWeight: "700",
    marginTop: 14,
    marginBottom: 8,
  },
  body: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 21,
  },
  card: {
    marginTop: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    backgroundColor: colors.background,
    padding: 14,
    gap: 6,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  cardTitle: {
    ...type.section,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 22,
    paddingHorizontal: 10,
    borderRadius: 30,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  chipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  cardHeadline: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 20,
    marginTop: 4,
  },
  cardNote: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
  },
  ask: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginTop: 6,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.backgroundTint,
  },
  askText: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
  },
  question: {
    ...type.subtitleMedium,
    marginTop: 8,
  },
  situationRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 2,
  },
  situation: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 50,
    borderWidth: 1,
    borderColor: colors.chipBorder,
    backgroundColor: colors.background,
    paddingHorizontal: 10,
  },
  situationChosen: {
    backgroundColor: colors.text,
  },
  situationLocked: {
    opacity: 0.4,
  },
  situationLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "700",
  },
  situationLabelChosen: {
    color: colors.background,
  },
  support: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 14,
    marginTop: 6,
    borderRadius: 50,
    borderWidth: 1,
    borderColor: colors.inputBorder,
  },
  supportOn: {
    borderColor: colors.primary,
    backgroundColor: colors.backgroundTint,
  },
  supportText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: "600",
  },
  supportTextOn: {
    color: colors.primary,
  },
  infoBlock: {
    marginTop: 18,
    gap: 10,
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  infoText: {
    flex: 1,
    color: colors.text,
    fontSize: 14,
    lineHeight: 19,
  },
  section: {
    ...type.section,
    marginTop: 22,
    marginBottom: 10,
  },
  meta: {
    ...type.small,
    color: colors.muted,
    marginTop: 4,
  },
  mapButton: {
    marginTop: 16,
  },
  timelineRow: {
    flexDirection: "row",
    gap: 12,
  },
  timelineRail: {
    width: 12,
    alignItems: "center",
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 4,
    backgroundColor: colors.inputBorder,
  },
  timelineDotCurrent: {
    backgroundColor: colors.primary,
  },
  timelineLine: {
    flex: 1,
    width: 2,
    marginVertical: 2,
    backgroundColor: colors.inputBorder,
  },
  timelineText: {
    flex: 1,
    paddingBottom: 14,
  },
  timelineLabel: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.7,
  },
  error: {
    color: colors.error,
    marginTop: 8,
  },
  hiddenBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 12,
    marginBottom: 12,
    borderRadius: 12,
    backgroundColor: statusVisualColors.negado.pill,
  },
  hiddenText: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
    lineHeight: 18,
  },
  composer: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    padding: 12,
    marginBottom: 14,
  },
  commentInput: {
    minHeight: 44,
    maxHeight: 120,
    color: colors.text,
    fontSize: 14,
    textAlignVertical: "top",
    paddingVertical: 4,
  },
  composerFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 6,
  },
  composerHint: {
    flex: 1,
    ...type.small,
    color: colors.muted,
  },
  composerCancel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
  },
  sendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  sendDisabled: {
    backgroundColor: colors.inputBorder,
  },
  commentHead: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  commentAuthor: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "700",
  },
  badge: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.text,
    backgroundColor: colors.tagGrey,
    borderRadius: 30,
    paddingHorizontal: 8,
    paddingVertical: 1,
    overflow: "hidden",
  },
  badgeStaff: {
    color: statusVisualColors.andamento.text,
    backgroundColor: statusVisualColors.andamento.pill,
  },
  commentMenu: {
    marginLeft: "auto",
  },
  commentVote: {
    ...type.small,
    color: colors.muted,
    marginTop: 2,
  },
  commentBody: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  commentMuted: {
    color: colors.muted,
    fontSize: 13,
    fontStyle: "italic",
    lineHeight: 18,
    marginTop: 4,
  },
  reportLink: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingVertical: 10,
    marginTop: 4,
  },
  reportText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
  },
  notice: {
    ...type.small,
    color: colors.text,
    marginTop: 4,
  },
  remove: {
    alignItems: "center",
    paddingVertical: 14,
    marginTop: 4,
  },
  removeText: {
    color: colors.error,
    fontSize: 15,
    fontWeight: "700",
  },
});
