export type Role = "CITIZEN" | "MANAGER" | "ADMIN";

export type OccurrenceStatus =
  | "REPORTADA"
  | "RECEBIDA"
  | "EM_ANALISE"
  | "EM_ATENDIMENTO"
  | "RESOLVIDA"
  | "ARQUIVADA"
  | "INVALIDA";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  /** null em contas criadas depois da D-035 (cadastro só com CEP). */
  cpf: string | null;
  role: Role;
  reputationScore: number;
  cep: string;
  neighborhood: string;
  santosNeighborhoodId: string | null;
  /** Foto de perfil (D-025); null = sem foto. */
  avatarUrl: string | null;
  createdAt: string;
};

export type AuthResponse = {
  user: AuthUser;
  accessToken: string;
  expiresIn: string;
  /** Sessão longa (D-033): troca-se em `POST /auth/refresh` quando o access token vence. */
  refreshToken: string;
};

/** Opção do menu da categoria (Figma), vinda do `GET /categories` (D-022). */
export type Subcategory = {
  id: string;
  name: string;
  description: string | null;
};

export type Category = {
  id: string;
  name: string;
  /** Vazio na categoria "Outros". Opcional só por segurança com uma API antiga. */
  subcategories?: Subcategory[];
};

/** Referência curta (id + nome) usada dentro de uma ocorrência. */
export type CategoryRef = {
  id: string;
  name: string;
};

export type PublicOccurrence = {
  id: string;
  title: string;
  description?: string;
  status: OccurrenceStatus;
  category: CategoryRef;
  /** null em ocorrências anteriores às subcategorias e na categoria "Outros". */
  subcategory?: CategoryRef | null;
  latitude: string | number;
  longitude: string | number;
  thumbnailUrl: string | null;
  votes: {
    UTIL: number;
    PERSISTE: number;
    INCORRETA: number;
    total: number;
  };
  createdAt: string;
  /**
   * Só no detalhe (`GET /occurrences/:id` com login, D-032): se quem vê é o autor e se ainda
   * pode editar/remover (enquanto "em análise"). O autor em si nunca vem no DTO público.
   */
  viewer?: {
    isAuthor: boolean;
    canEdit: boolean;
    /** Voto de situação vigente de quem vê (D-036); null = não votou. */
    myVote: { kind: SituationKind; at: string; canChangeAt: string } | null;
    /** Marcou "também me afeta". */
    supported: boolean;
  };
  /** Situação na comunidade (D-036), separada do status oficial. Ausente numa API antiga. */
  community?: CommunityInfo;
  /** Oculta por denúncias/moderação (D-037): só o autor e a moderação chegam a ver. */
  hidden?: boolean;
};

export type SituationKind = "STILL_THERE" | "RESOLVED";

export type CommunityState = "NONE" | "CONFIRMED" | "CHECKING" | "MAYBE_RESOLVED" | "COMMUNITY_RESOLVED" | "REOPENED";

export type CommunityInfo = {
  state: CommunityState;
  since: string;
  /** Pessoas (sem o autor) que confirmaram "ainda está aqui" nos últimos 30 dias. */
  confirmations: number;
  resolvedVotes: number;
  supports: number;
  lastActivityAt: string | null;
  /** Votação fechada: o status oficial foi encerrado. */
  frozen: boolean;
  /** Sem atividade de situação há 60 dias. */
  stale: boolean;
};

export type TimelineEvent = {
  type: "CREATED" | "OFFICIAL_STATUS" | "COMMUNITY_STATE";
  at: string;
  from?: string | null;
  to?: string;
};

/** Comentário na linha do tempo (D-037). O autor aparece como "Maria S.". */
export type CommentItem = {
  type: "COMMENT";
  at: string;
  id: string;
  body: string | null;
  state: "visible" | "hidden" | "removed";
  author: { name: string; avatarUrl: string | null; isOccurrenceAuthor: boolean; isStaff: boolean } | null;
  vote: SituationKind | null;
  edited: boolean;
  mine: boolean;
  canEdit: boolean;
};

export type TimelineItem = TimelineEvent | CommentItem;

type ReportReasonCounts = Partial<Record<"FALSE" | "DUPLICATE" | "WRONG_LOCATION" | "INAPPROPRIATE", number>>;

/** Item da fila de moderação (D-037). Só MANAGER/ADMIN recebem. */
export type ModerationItem = {
  targetType: "OCCURRENCE" | "COMMENT";
  targetId: string;
  reasons: ReportReasonCounts;
  total: number;
  since: string;
  notes: string[];
  author: { id: string; name: string; email: string; role: Role; blockedAt: string | null };
  occurrence?: {
    id: string;
    title: string;
    description: string;
    category: string;
    status: OccurrenceStatus;
    thumbnailUrl: string | null;
    hidden: boolean;
    removed: boolean;
    createdAt: string;
  };
  comment?: {
    id: string;
    body: string;
    occurrenceId: string;
    occurrenceTitle: string;
    hidden: boolean;
    removed: boolean;
    createdAt: string;
  };
};

export type SimilarOccurrence = {
  id: string;
  title: string;
  status: OccurrenceStatus;
  thumbnailUrl: string | null;
  createdAt: string;
  distanceMeters: number;
};

export type EvaluationType = "UTIL" | "PERSISTE" | "INCORRETA";

export type StoredImage = {
  url: string;
  thumbnailUrl: string;
  publicId: string;
};

/** Reputação provisória (D-024): 5 × positivas ÷ recebidas; score null = sem avaliações. */
export type Reputation = {
  score: number | null;
  scale: number;
  positive: number;
  received: number;
};

/** `GET /me/profile` — perfil do próprio usuário (D-025). */
export type MyProfile = {
  user: AuthUser;
  stats: {
    occurrences: number;
    evaluationsGiven: number;
    evaluationsReceived: number;
    reputation: Reputation;
  };
  recentOccurrences: PublicOccurrence[];
  /** Pontos, nível e faixa de confiabilidade (D-038). Ausente numa API antiga. */
  gamification?: Gamification;
};

export type TrustTier = "NEW" | "FORMING" | "TRUSTED" | "HIGHLY_TRUSTED";

export type Gamification = {
  points: number;
  pendingPoints: number;
  pendingCount: number;
  level: { number: number; name: string; min: number; nextMin: number | null; nextName: string | null; progress: number };
  trust: { tier: TrustTier; label: string; decided: number };
};

export type NotificationType = "COMMUNITY_STATE" | "OFFICIAL_STATUS" | "NEW_COMMENT" | "MODERATION" | "POINTS" | "LEVEL_UP";

/** Notificação dentro do app (D-038). */
export type AppNotification = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  occurrenceId: string | null;
  points: number | null;
  read: boolean;
  createdAt: string;
};

export type NotificationsPage = { items: AppNotification[]; total: number; unread: number };

export type MyOccurrencesPage = {
  items: PublicOccurrence[];
  total: number;
};
