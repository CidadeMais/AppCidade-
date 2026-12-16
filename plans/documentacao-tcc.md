---
status: implementado
tema: documentação acadêmica (TCC: Capítulo 2 e anteprojeto)
atualizado: 2026-11-23
---

# Documentação do TCC (Capítulo 2 e anteprojeto)

> Plano vivo dos documentos acadêmicos entregues à Fatec (Capítulo 2 – Desenvolvimento e Anteprojeto do Projeto de Graduação I). Os arquivos ficam fora do Git, em `cidade+/TCC/` (Word + PDF + figuras). Os scripts geradores ficam fora do repositório (scratchpad da sessão).

## Histórico

- **2026-11-13:** Capítulo 2 (21 p.) e anteprojeto (7 p.) gerados a partir do código (commit da época, regra de bairro ainda descrita como ativa), com trechos em amarelo para os autores completarem (capturas de tela, declaração de IA, data da apresentação).

## 2026-11-23 — Feedback do professor, nova regra de bairro e versão final para envio

### Pedido (prompt estruturado)

**Papel e objetivo:** atuar como redator técnico-acadêmico do projeto e deixar o Capítulo 2 e o anteprojeto **prontos para a entrega final**, aplicando o feedback do orientador e a mudança da regra de negócio de bairro.

**Modo:** implementação (alterar documentos). Não há mudança de código: a regra já está desligada no código (D-018).

**Contexto:**
- Feedback recebido (imagem enviada pelo usuário):
  1. "Não preenche a declaração de uso de IA";
  2. "Não cita em Objetivos Específicos possíveis tecnologias a serem utilizadas para a implementação do projeto";
  3. "Todas as referências do respectivo capítulo devem estar também, de modo 'casado', nos parágrafos do texto";
  4. "Anteprojeto não tem a assinatura do orientador".
- Orientação recebida: mudar a regra "usuários só podem criar ocorrências dentro do seu bairro".
- Data da apresentação: **26/11/2026**.
- Os documentos de 2026-11-13 descrevem o sistema daquela data; desde então o código mudou (D-018 a D-033).

**Auditoria (antes de editar):**
- Conferir no código qual é a regra atual de localização da ocorrência (`OCCURRENCE_GEOFENCE_ENABLED`, schema Zod).
- Listar no Capítulo 2 e no anteprojeto todo trecho que cite a regra de bairro (requisitos, regras de negócio, casos de uso, fluxos, código, objetivos).
- Listar os trechos que ficaram falsos com as mudanças posteriores (categorias, subcategorias, upload, refresh token, edição/remoção, perfil, tabelas novas), pois um documento final não pode afirmar o que o código já não faz.
- Verificar o "casamento" de citações × referências nos dois documentos.
- Listar todas as marcações/comentários (trechos em amarelo).

**Seções do pedido:**
1. **Feedback 1 (IA):** declaração preenchida nos dois documentos, sem trechos em aberto.
2. **Feedback 2 (tecnologias nos objetivos específicos):** garantir no anteprojeto; o Capítulo 1 não está na base (pendência dos autores).
3. **Feedback 3 (referências casadas):** toda referência citada no texto e toda citação com referência.
4. **Feedback 4 (assinatura do orientador):** campo de assinatura claro no anteprojeto; a assinatura em si é do professor.
5. **Regra de bairro:** atualizar documentos (TCC) e regras de negócio do projeto (`PROJECT_CONTEXT`, `DECISIONS`) para a nova regra.
6. **Remover comentários/marcações** dos documentos.
7. **Data da apresentação 26/11/2026** no cronograma.

**Entregáveis:** `TCC/Cidade+ capítulo 2.docx/.pdf`, `TCC/Cidade+ anteprojeto.docx/.pdf`, figuras atualizadas, este plano, `PROJECT_CONTEXT.md` e `DECISIONS.md` atualizados.

**Restrições:** não alterar código, schema nem migrations; não ler `.env`; não inventar referências; não acrescentar escopo além de corrigir o que ficou falso.

**Relatório final:** uma linha por item do feedback, pela regra de bairro, pelas marcações e pela data; arquivos modificados; pendências.

**Resultado esperado:** dois documentos sem marcações, coerentes com o código atual e com o feedback, prontos para envio antes da apresentação de 26/11/2026.

### Auditoria

- **Regra de localização no código:** `OCCURRENCE_GEOFENCE_ENABLED` com padrão `false` (`apps/api/src/config/env.ts`); o app não chama mais o `geofence-check`; latitude/longitude são sempre validadas no schema (±90/±180). Ou seja, a ocorrência pode ser registrada **em qualquer local**. Nenhuma mudança de código é necessária.
- **Interpretação adotada:** a nova regra é a que o código já aplica (qualquer local, sem vínculo com o bairro residencial). A verificação espacial continua no código como recurso configurável, desligado.
- **Trechos afetados pela regra de bairro:** Cap. 2 – RF07, RN02 e parágrafo seguinte, Figura 3 (include "Validar localização no bairro"), Quadro 4 (passos 3–4, 9 e fluxos A1/A2), seção 2.2 (relação usuário–bairro), seção 2.3 (Figura 6 do geofence e texto), Quadro 6 (rota `geofence-check`); Anteprojeto – introdução e 4º objetivo específico.
- **Trechos desatualizados por outras decisões:** categorias (D-019), subcategorias (D-022), upload pronto (P-001 resolvido), sessão com refresh token (D-033), edição/remoção pelo autor (D-032), perfil/configurações (D-025), mapa como tela inicial e "perto de você" (D-023), escolha do local no mapa, tabelas `subcategories` e `refresh_tokens` e colunas novas no MER, rotas novas.
- **Marcações em amarelo:** Cap. 2 – capturas de tela (seção 2.4) e item de IA sobre o código; Anteprojeto – data da apresentação.

### Etapas
- [x] Registrar o pedido e a auditoria (este plano)
- [x] Atualizar `PROJECT_CONTEXT.md` (regra 2) e `DECISIONS.md` (nova D-034; D-018 substituída)
- [x] Atualizar figuras (casos de uso e MER)
- [x] Revisar o Capítulo 2 (regra, estado atual, sem marcações)
- [x] Revisar o anteprojeto (objetivos, IA, assinatura, cronograma até 26/11)
- [x] Gerar Word/PDF e conferir página por página

### Resultado (2026-11-23)

| Item | O que foi feito |
|---|---|
| Feedback 1 – declaração de IA | Preenchida e sem trechos em aberto nos **dois** documentos (Claude no texto; Cursor e Claude Code no código), com campos de assinatura dos alunos. |
| Feedback 2 – tecnologias nos objetivos específicos | Anteprojeto: os 8 objetivos citam a tecnologia de cada frente. **Capítulo 1 não está na base**: os autores precisam aplicar o mesmo ajuste nele. |
| Feedback 3 – referências casadas | Verificação automática no gerador (`fonte/comum.js → checkCitations`): toda referência é citada no texto e toda citação tem referência. Passou nos dois documentos. |
| Feedback 4 – assinatura do orientador | Capa do anteprojeto com bloco "Validação do Orientador", linha de assinatura, nome do Prof. Davi Silvestre e data. A assinatura em si precisa ser colhida com o professor. |
| Regra de bairro | D-034 (definitiva) e PROJECT_CONTEXT regra 2. Cap. 2: RF07, RN02 e parágrafo explicando a mudança, caso de uso "Validar localização no bairro" removido, fluxo do UC07 refeito, seção 2.2 e 2.3 sem a restrição (o código de verificação espacial é citado como recurso desligado). Anteprojeto: introdução e 4º objetivo. |
| Estado atual do sistema | Cap. 2 atualizado com D-019, D-022, D-023, D-025, D-032, D-033 e P-001 resolvido: 19 RF, 9 RN, 12 casos de uso, MER com 9 tabelas, rotas e telas atuais. |
| Marcações/comentários | Nenhum `w:highlight` nem comentário nos .docx (conferido no XML). O pedido de capturas de tela foi retirado; a seção 2.4 descreve as telas em quadro. |
| Apresentação | Cronograma do anteprojeto termina em "Entrega final e apresentação do TCC (26/11)". |

**Arquivos:** `cidade+/TCC/Cidade+ capítulo 2.docx/.pdf` (23 p.), `cidade+/TCC/Cidade+ anteprojeto.docx/.pdf` (8 p.), `cidade+/TCC/figuras/`; geradores em `cidade+/TCC/fonte/`.

**Como regenerar:** instale `docx@9` e `@resvg/resvg-js` numa pasta qualquer e rode, em `TCC/fonte`, com `NODE_PATH=<pasta>/node_modules`: `node diagrams.js`, `node capitulo2.js ..`, `node anteprojeto.js ..`; depois `export.ps1 -src <docx> -pdf <pdf>` (Word atualiza o sumário e exporta o PDF).

**Pendências dos autores:** colher a assinatura do orientador no anteprojeto; assinar as declarações de IA; confirmar a frase sobre Cursor/Claude Code; ajustar o Capítulo 1 (tecnologias nos objetivos e IA); D-034 "pendente de investigação": a orientação pode ter sido "qualquer local de Santos".
