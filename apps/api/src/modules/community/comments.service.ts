import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../utils/http-error.js";
import { notify } from "../gamification/gamification.service.js";

/**
 * Comentários (D-037; plano de gamificação, seção 5.2): lista plana, ligada ao voto de
 * situação de quem comenta, sem pontos. O nome aparece como "Maria S." (primeiro nome +
 * inicial do último sobrenome).
 */

export const COMMENT_EDIT_WINDOW_MS = 15 * 60 * 1000;
/** Voto feito até este tempo antes do comentário ganha o selo na linha do tempo. */
export const COMMENT_VOTE_LINK_MS = 60 * 60 * 1000;

/** "Maria Silva Santos" → "Maria S."; nome único fica como está. */
export function displayName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Morador";
  const first = parts[0]!;
  if (parts.length === 1) return first;
  return `${first} ${parts[parts.length - 1]!.charAt(0).toUpperCase()}.`;
}

/**
 * Filtro simples de linguagem ofensiva (bloqueia o envio com aviso). Lista curta e
 * conservadora, comparada sem acentos e por palavra inteira; não substitui a moderação.
 */
const BLOCKED_WORDS = [
  "porra",
  "caralho",
  "merda",
  "puta",
  "puto",
  "viado",
  "arrombado",
  "desgracado",
  "vagabundo",
  "vagabunda",
  "otario",
  "idiota",
  "imbecil",
  "babaca",
  "cuzao",
  "fdp",
  "vsf",
  "piranha",
];

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export function hasOffensiveLanguage(text: string) {
  const words = normalize(text).split(/[^a-z0-9]+/);
  return words.some((w) => BLOCKED_WORDS.includes(w));
}

function cleanBody(body: string) {
  const text = body.trim();
  if (text.length < 3) throw new HttpError(400, "O comentário precisa ter pelo menos 3 caracteres.");
  if (text.length > 500) throw new HttpError(400, "O comentário pode ter no máximo 500 caracteres.");
  if (hasOffensiveLanguage(text)) {
    throw new HttpError(400, "O comentário tem linguagem ofensiva. Reescreva sem palavrões ou ofensas.");
  }
  return text;
}

/** Ocorrência visível para receber comentários (não removida nem oculta). */
async function commentableOccurrence(occurrenceId: string) {
  const occurrence = await prisma.occurrence.findFirst({
    where: { id: occurrenceId, deletedAt: null, hiddenAt: null },
    select: { id: true, userId: true, title: true },
  });
  if (!occurrence) throw new HttpError(404, "Ocorrência não encontrada.");
  return occurrence;
}

export async function createComment(userId: string, occurrenceId: string, body: string, now = new Date()) {
  const text = cleanBody(body);
  const occurrence = await commentableOccurrence(occurrenceId);
  // Selo do voto: o voto vigente de quem comenta, se feito há pouco (comentário serve à validação).
  const vote = await prisma.situationVote.findFirst({
    where: {
      occurrenceId,
      userId,
      supersededAt: null,
      createdAt: { gte: new Date(now.getTime() - COMMENT_VOTE_LINK_MS) },
    },
    select: { id: true },
  });
  const comment = await prisma.comment.create({
    data: { occurrenceId, userId, body: text, situationVoteId: vote?.id ?? null, createdAt: now },
  });
  // Aviso ao autor da ocorrência (D-038), sem identificar além de "Maria S.".
  if (occurrence.userId !== userId) {
    const author = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    await notify(prisma, {
      userId: occurrence.userId,
      type: "NEW_COMMENT",
      title: "Novo comentário na sua ocorrência",
      body: `${displayName(author?.name ?? "")}: “${text.length > 90 ? `${text.slice(0, 87)}…` : text}”`,
      occurrenceId,
    });
  }
  return { id: comment.id };
}

async function ownComment(userId: string, commentId: string) {
  const comment = await prisma.comment.findFirst({ where: { id: commentId, deletedAt: null } });
  if (!comment) throw new HttpError(404, "Comentário não encontrado.");
  if (comment.userId !== userId) throw new HttpError(403, "Só quem escreveu pode alterar o comentário.");
  return comment;
}

/** Editar: só o autor, até 15 minutos depois de publicar (marca "editado"). */
export async function editComment(userId: string, commentId: string, body: string, now = new Date()) {
  const comment = await ownComment(userId, commentId);
  if (now.getTime() - comment.createdAt.getTime() > COMMENT_EDIT_WINDOW_MS) {
    throw new HttpError(409, "O prazo para editar (15 minutos) acabou. Escreva um novo comentário.");
  }
  if (comment.hiddenAt) throw new HttpError(409, "Este comentário está oculto pela moderação.");
  await prisma.comment.update({ where: { id: commentId }, data: { body: cleanBody(body), editedAt: now } });
  return { id: commentId };
}

/** Excluir: só o autor; exclusão lógica ("removido pelo autor" na linha do tempo). */
export async function deleteComment(userId: string, commentId: string) {
  await ownComment(userId, commentId);
  await prisma.comment.update({ where: { id: commentId }, data: { deletedAt: new Date() } });
  return { removed: true };
}
