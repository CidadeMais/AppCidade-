---
status: implementado
tema: documentação acadêmica (plano de marketing digital)
atualizado: 2026-11-27
---

# Plano de marketing digital do Cidade+

> Plano vivo do documento acadêmico "Plano de Marketing — Aplicativo de reporte urbano Cidade+" (disciplina de marketing digital). O documento fica fora do Git, em `cidade+/Marketing/` (Word + PDF). O gerador fica em `cidade+/Marketing/fonte/`.

## 2026-11-27 — Atualizar e completar o plano usando o do Vezzo como exemplo

### Pedido (prompt estruturado)
**Mensagem original:** "quero que voce atualize o plano de marketing do cidade mais use como exemplo o plano de marketing do vezzo e complete o plano de marketing do cidade mais" (anexos: `Plano de Marketing CidadeMais.pdf`, 26 p., e `PLANO_DE_MARKETING_Vezzo.pdf`, 40 p.).

**Papel e objetivo:** atue como redator acadêmico de marketing digital que conhece o produto por dentro. Entregue o plano do Cidade+ **completo**, com a mesma estrutura do plano do Vezzo (seções 1 a 10 e anexos), e **atualizado** com o estado real do app.

**Contexto:**
- O plano do Cidade+ termina na seção 7.5. Faltam:
  - 8 Orçamento (8.1 a 8.4);
  - 9 Monitoramento e avaliação (9.1 a 9.4);
  - 10 Considerações finais;
  - Anexos.
- O sumário também não lista essas partes.
- O Vezzo é só o **modelo de estrutura e de profundidade**. Não copiar texto nem números dele.

**Auditoria pedida:** listar os trechos do plano atual que ficaram falsos diante do código e das decisões (D-018/D-034, D-023, D-030, D-032, D-033, P-001, hospedagem).

**Entregável:**
- `cidade+/Marketing/Plano de Marketing CidadeMais.docx` e `.pdf`;
- o gerador em `cidade+/Marketing/fonte/`.

**Restrições:**
- preservar a estratégia, as metas, os responsáveis e o tom dos autores;
- mudar só o que ficou falso e completar o que falta;
- valores de custo marcados como estimativa, com a fonte;
- não inventar resultados, depoimentos, parcerias nem preços já decididos;
- não alterar código.

**Modo:** implementar (gerar o documento).

### Auditoria (plano atual × código e decisões)
| Trecho do plano | Situação real | Fonte |
|---|---|---|
| 1.2, 2.1, 2.5, 3.3, 3.4, 4.1, 4.3, 5.2, 6: "no MVP o app opera em um único bairro-piloto", "registro validado no servidor e só vale dentro da área liberada", "se a geofence barrar…" | A ocorrência pode ser registrada **em qualquer local** (GPS ou ponto escolhido no mapa). A verificação de bairro existe no código, mas está desligada de vez | D-018 → D-034, `OCCURRENCE_GEOFENCE_ENABLED=false` |
| 2.1: "envio de foto em nuvem de produção incompleto"; "o app abre no celular via Expo" | Fotos no Cloudinary em produção; API no Railway, banco no Neon; APK Android instalável que funciona sem o computador da equipe | P-001, [[hospedagem-e-deploy]] |
| 2.1 e 4.3: produto descrito como "feed, mapa, voto" | Também: mapa como tela inicial, busca de endereço, "Perto de você", perfil com reputação, edição e remoção pelo autor, sessão longa | D-023, D-030, D-025, D-032, D-033 |
| 2.1, 4.3, 7.4: "polígonos oficiais", "limite oficial de Santos carregado" | Deixou de ser bloqueio do registro (D-034). Continua pendente só para estatística por bairro | D-034 |
| 1.2, 7.4: "aplicativo para Android e iOS", "já existem" | O código é multiplataforma, mas só há build Android (APK preview). O app não está nas lojas. **Não há analytics no app** | `eas.json`, PROJECT_CONTEXT |
| 6.6: "notificações incompletas" | A aba Notificações é só um espaço reservado | PROJECT_CONTEXT |
| 7.2: "entrega do produto prevista para 26/11/2026" | Data já passou (apresentação do TCC) | [[documentacao-tcc]] |
| 3.2 diz que o usuário desiste se pedirem CPF | O cadastro **exige CPF** | `auth.schemas.ts` |

### Estratégia
- **Bairro-piloto:** continua como **recorte de divulgação** (parceiros, conteúdo e metas), não como trava técnica. A "regra de honestidade territorial" passa a ser: não prometer atendimento nem parceria onde não houver acompanhamento.
- **Seções novas:** seguem a estrutura do Vezzo, com conteúdo próprio do Cidade+:
  - custos reais de infraestrutura e de lojas, como estimativa datada;
  - KPIs ligados às metas da 5.2;
  - medição possível hoje: banco de dados, sem analytics;
  - ações corretivas, incluindo o CPF no cadastro.
- **Anexos:**
  - mensagem-modelo para WhatsApp;
  - FAQ de privacidade, conferido com o DTO público;
  - roteiro do Reels;
  - texto do cartaz com QR;
  - formulário de avaliação.
- **Formato:** igual ao original (Times New Roman 12, espaçamento 1,5, justificado, títulos em caixa alta, número de página no canto superior direito), com o sumário atualizado pelo Word.

### Etapas
- [x] Gerador `Marketing/fonte/marketing.js` (docx 9), com as seções 1 a 7 revisadas, as seções 8 a 10 e os anexos
- [x] Gerar o .docx e exportar o PDF pelo Word (atualiza o sumário)
- [x] Conferir as páginas (sumário, tabelas, quebras) e procurar resquícios de "geofence" e "bairro liberado"
- [x] Registrar o resultado aqui

### Resultado (2026-11-27)
**Entregue:** `cidade+/Marketing/Plano de Marketing CidadeMais.docx` e `.pdf` (42 p.). Gerador: `cidade+/Marketing/fonte/marketing.js`.

**Seções 1 a 7 (atualizadas):** mesma estratégia, metas, responsáveis e tom. Mudou só o que ficou falso:
- regra de bairro → recorte de divulgação (D-034);
- produto em produção, com mapa inicial, busca, edição e remoção, e sessão longa;
- limites reais (sem painel, sem notificações, fora das lojas, só Android, sem analytics);
- CPF no cadastro;
- data de 26/11;
- ação 2 inclui a publicação na Google Play e o analytics;
- nome da Ana Carolina padronizado como na capa.

**Seções novas:**
- **8 Orçamento:** cerca de R$ 514 nos primeiros 90 dias e cerca de R$ 2.121 no 1º ano (R$ 1.105 opcionais); câmbio de referência R$ 5,60; custo por cadastro e ROI com ponto de equilíbrio ilustrativo;
- **9 Monitoramento:**
  - KPIs ligados à 5.2, com definição de "ocorrência válida";
  - MAU medido pelas renovações de sessão até haver analytics;
  - meta de satisfação acrescentada;
  - tabela de ações corretivas;
- **10 Considerações finais;**
- **Anexos A a E:** WhatsApp, FAQ, roteiro de 15 s, cartaz e formulário.

**Conferência:** sumário gerado pelo Word; páginas renderizadas e revisadas (capa, sumário, SWOT, tabelas de orçamento, anexos); nenhum resquício de "geofence" ou "bairro liberado".

**Como regenerar:** `NODE_PATH=<pasta com docx@9>/node_modules node marketing.js ..` em `Marketing/fonte`; depois `TCC/fonte/export.ps1 -src <docx> -pdf <pdf>`.

**Pendências dos autores:**
- confirmar os tetos de mídia, os cartazes e as horas semanais propostos;
- confirmar os preços das lojas e o câmbio na data da compra;
- decidir se o CPF continua obrigatório no cadastro (citado como risco em 3.2 e 9.4);
- o FAQ diz "criada por estudantes da Fatec": ajustar se preferirem não citar.

## 2026-11-27 — Cadastro sem CPF (só CEP) no documento

### Pedido (prompt estruturado)
**Mensagem original:** "pode gerar o documento dizendo que foi removido a obrigatoriedade do cpf e agora apenas o cep é pedido dps vamos mudar isso no app mais pra frente se tiver um forma de contar isso no documento que a obrigatoriedade do cpf foi removida sem invetar campos novos ou perder o sentido poode fazer tb"

**Papel e objetivo:** atue como redator do plano de marketing e regenere o documento com a decisão da equipe:
- o CPF deixa de ser obrigatório;
- o cadastro pede nome, e-mail, senha e o CEP de Santos;
- o documento conta essa mudança como decisão (motivo: atrito e LGPD).

**Contexto:**
- Antes, o documento tratava o CPF como risco (seções 2.1, 3.2, 3.4, 5.2 e 9.4 e o FAQ).
- A equipe queria o CPF para inibir conteúdo ofensivo.
- Na conversa ficou claro que o CPF sem validação não inibe abuso e que a proteção real vem da moderação.

**Restrições:**
- não inventar campos novos no cadastro;
- manter o sentido do plano;
- a proteção contra abuso entra como moderação em desenvolvimento, não como algo pronto.

**Divergência aceita pelo usuário:** o app ainda exige CPF (`auth.schemas.ts`). A remoção no app fica para depois. O Capítulo 2 do TCC também cita o CPF.

**Modo:** implementar (regenerar o documento).

### Trechos alterados
- 2.1: a limitação vira a decisão tomada;
- 2.5: nova força "cadastro curto";
- 3.2: parágrafo explicando a decisão;
- 3.4: tabela da jornada;
- 5.2: regra de decisão e riscos;
- 7.4: moderação nas pendências;
- 9.4: a linha do CPF vira conteúdo ofensivo e moderação;
- Anexo B: perguntas sobre os dados.

### Resultado (2026-11-27)
- **Documento regenerado (43 p.), contando a remoção da obrigatoriedade do CPF:**
  - 3.2: novo parágrafo com a ideia original (inibir abuso), por que não funciona (CPF digitado não comprova identidade, atrito, LGPD) e a decisão (cadastro com nome, e-mail, senha e CEP);
  - 2.1, 2.5 (força "cadastro curto"), 3.4, 5.2, 7.4 (moderação nas pendências), 9.4 (nova linha "fotos ou textos ofensivos"), 10 e Anexo B ajustados;
  - nenhum campo novo inventado.
- **Pendente no app:** tirar o CPF do cadastro (`auth.schemas.ts`, telas de cadastro, `users.cpf` no schema) e implementar a moderação. Ver D-035.
- **Pendente nos documentos do TCC:** o Capítulo 2 ainda descreve o CPF no cadastro e no MER.

