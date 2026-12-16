import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { NotificationsPage } from "../lib/types";
import { useAuthStore } from "../store/auth";
import { profileKey } from "./use-profile";

export const notificationsKey = ["notifications"] as const;

/** Notificações dentro do app (D-038). A API consolida os pontos antes de listar. */
export function useNotifications() {
  const token = useAuthStore((state) => state.token);
  return useQuery({
    queryKey: notificationsKey,
    queryFn: () => api<NotificationsPage>("/me/notifications?take=50"),
    enabled: Boolean(token),
  });
}

/** Contador de não lidas para o ícone da barra; atualiza a cada minuto e ao voltar ao app. */
export function useUnreadCount() {
  const token = useAuthStore((state) => state.token);
  return useQuery({
    queryKey: [...notificationsKey, "unread"],
    queryFn: () => api<{ unread: number }>("/me/notifications/unread"),
    enabled: Boolean(token),
    refetchInterval: 60_000,
    select: (data) => data.unread,
  });
}

/** Marca como lidas (todas, sem `ids`). */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => api("/me/notifications/read", { body: ids ? { ids } : {} }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: notificationsKey }),
        queryClient.invalidateQueries({ queryKey: profileKey }),
      ]);
    },
  });
}
